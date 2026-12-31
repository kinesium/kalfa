import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { sectionCommand, taskCommand } from '../modules/planner/commands/task.ts';
import { main } from '../src/cli/main.ts';
import { continuePrompt, isContinueWord } from '../src/core/continue-word.ts';
import { readLine, recentLines, writeLine } from '../src/core/line-of-work.ts';
import { HANDOFFS_KEPT, lastHandoff, writeHandoff } from '../src/core/handoff.ts';
import { registryPath } from '../src/core/agents.ts';
import { dispatch } from '../src/core/dispatcher.ts';
import { projectKey } from '../src/core/memory/home.ts';
import { memoryHome } from '../src/core/memory/homes.ts';
import { taskShortId } from '../src/core/short-id.ts';
import { COMPACT_FOCUS_MAX, compactFocus } from '../src/core/task-record.ts';
import { taskStore } from '../src/core/task-store.ts';
import { wakePath } from '../src/core/wake.ts';
import { coreModule } from '../src/modules/core.ts';
import { fakeAdapter, machineWith, ownModule, raise, registry, sessionStart } from './fakes.ts';
import { captureIo, gitRepo, SENDER_LINES, tempDir } from './helpers.ts';
import { oldPlace, putOldRecord, putRecord } from './task-fixtures.ts';
import { noticesOf } from '../src/core/events.ts';

/** The machine of these tests, and a session of the fake harness on it. */
const env = { HOME: tempDir() };
const inHarness = { ...env, KALFA_FAKE_HARNESS: '1' };

const docs = { name: 'docs', handlers: { 'section.close': () => ({ context: 'docs saw it' }), 'task.close': () => ({ context: 'docs closes' }) } };
const modules = registry(coreModule, ownModule('planner'), docs);
const adapters = new Map([['fake', fakeAdapter]]);
const task = taskCommand(adapters, modules);
const section = sectionCommand(adapters, modules);

const PLAN = '---\ntitle: Monitoring\ntype: plan\nstatus: active\n---\n\n- [x] **Prove** the platforms.\n- [ ] **Render** core/monitoring.\n';

function repo(kalfaYaml = 'schema: 1\nmodules: [docs]\n', ignore = '.kalfa/\n'): string {
	const root = gitRepo({ 'kalfa.yaml': kalfaYaml, '.gitignore': ignore, 'docs/plan.md': PLAN, 'docs/log.md': '---\ntype: log\n---\n' });
	execFileSync('git', ['-C', root, 'checkout', '-q', '-b', 'feat/monitoring']);
	return root;
}


/** The record of Task feat-monitoring in the Memory home. */
const recordIn = (root: string) => join(taskStore(root, env).tasks, 'feat-monitoring.md');

/** A repository with Task feat-monitoring open on its branch, one Section closed. */
async function openTask(on: NodeJS.ProcessEnv = env) {
	const root = repo();
	await task.run(['start', '--done-when', 'it works', 'Build the monitoring'], captureIo(root, on));
	await section.run(['close', 'proven'], captureIo(root, on, '**Done:** x\n**Found:** the API answers.\n**Next:** render it.\n'));
	const context = { project: { root, file: undefined }, machine: machineWith(), env, capabilities: new Set<never>() };
	const base = { harness: 'fake', cwd: root, name: 'session.start' as const };
	return { root, context, base };
}

test('start, close Sections, close: the whole Task in one record', async () => {
	const root = repo();
	let io = captureIo(root, inHarness);
	assert.equal(await task.run(['start', '--done-when', 'it works', 'Build', 'the', 'monitoring', '--plan', 'docs/plan.md'], io), 0);
	const path = recordIn(root);
	assert.deepEqual(io.stdout, [`Task feat-monitoring started: ${path}`]);

	io = captureIo(root, inHarness, '**Done:** proved.\n\n**docs.pages:** runbook\n\n**Next:** render.\n');
	assert.equal(await section.run(['close', 'platforms proven'], io), 0);
	assert.deepEqual(io.stdout, [`Section "platforms proven" recorded in ${path}`, 'Task list: mark the item for "platforms proven" completed.', 'docs saw it']);

	await assert.rejects(task.run(['close'], captureIo(root, inHarness, '**Done:** all done.\n')), /the Task has a finish line:\n {2}Done when: it works\nCheck it, ask the user/);
	await assert.rejects(task.run(['close'], captureIo(root, inHarness, '**Done when:** yes\n')), /starts with "holds — " or "not met — "/);
	assert.match(readFileSync(path, 'utf8'), /status: open\n/);
	io = captureIo(root, inHarness, '**Done:** all done.\n\n**Done when:** holds — the test reads it back.\n');
	assert.equal(await task.run(['close'], io), 0);
	assert.deepEqual(io.stdout, [`Task feat-monitoring closed: ${path}`, 'docs closes']);
	const text = readFileSync(path, 'utf8');
	assert.match(text, /done-when: it works\nstatus: closed\n/);
	assert.match(text, /## Section: platforms proven\n\n\*Closed .*Z on \S+\*\n\n\*\*Done:\*\* proved\.\n\n\*\*docs\.pages:\*\* runbook/);
	assert.match(text, /## Close\n\n\*\*Done:\*\* all done\.\n\n\*\*Done when:\*\* holds — the test reads it back\.\n$/);

	await assert.rejects(section.run(['close', 'late'], captureIo(root, inHarness, '**Done:** x\n')), /Task 'feat-monitoring' is closed/);
});

interface Times {
	startedAt?: string;
	closedAt?: string;
	sectionTitles: string[];
	sectionTimes: (string | null)[];
}

/** The times of the repository's one Task, which `task list` and `task show` must give alike. */
async function timesOf(root: string): Promise<Times> {
	const document = async (...args: string[]) => {
		const io = captureIo(root, env);
		assert.equal(await task.run([...args, '--json'], io), 0);
		return JSON.parse(io.stdout[0]!);
	};
	const pick = ({ startedAt, closedAt, sectionTitles, sectionTimes }: Times): Times => ({ startedAt, closedAt, sectionTitles, sectionTimes });
	const listed = pick((await document('list')).tasks[0]);
	assert.deepEqual(pick((await document('show', '--task', 'feat/monitoring')).task), listed);
	return listed;
}

test('the start, each Section close and the Task close keep their exact time', async () => {
	const root = repo();
	const before = new Date().toISOString();
	await task.run(['start', '--done-when', 'it works', 'goal'], captureIo(root, env));
	assert.equal((await timesOf(root)).closedAt, undefined, 'an open Task has no closing time');
	for (const title of ['one', 'two']) await section.run(['close', title], captureIo(root, inHarness, '**Done:** x\n'));
	await task.run(['close'], captureIo(root, inHarness, '**Done when:** holds — the test closed it.\n'));
	const after = new Date().toISOString();

	const { startedAt, closedAt, sectionTitles, sectionTimes } = await timesOf(root);
	assert.deepEqual(sectionTitles, ['one', 'two']);
	const times = [before, startedAt, ...sectionTimes, closedAt, after];
	for (const time of times) assert.match(time ?? '', /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
	assert.deepEqual(times, [...times].sort(), 'in the order they happened');
});

test('a record from before the times reads, takes a Section and closes; nothing is filled in for the old part', async () => {
	const root = repo();
	const old = '---\nschema: 1\ngoal: old\nstatus: open\nstarted: 2026-10-01\n---\n\n## Section: first\n\n**Done:** x\n';
	const path = oldPlace(root, 'tasks', 'feat-monitoring.md');
	mkdirSync(oldPlace(root, 'tasks'), { recursive: true });
	writeFileSync(path, old);
	assert.deepEqual(await timesOf(root), { startedAt: undefined, closedAt: undefined, sectionTitles: ['first'], sectionTimes: [null] });

	await section.run(['close', 'second'], captureIo(root, inHarness, '**Done:** y\n'));
	await task.run(['close'], captureIo(root, inHarness));
	const { startedAt, closedAt, sectionTitles, sectionTimes } = await timesOf(root);
	assert.equal(startedAt, undefined);
	assert.ok(closedAt);
	assert.deepEqual(sectionTitles, ['first', 'second']);
	assert.equal(sectionTimes[0], null);
	assert.ok(sectionTimes[1]);
	assert.match(readFileSync(path, 'utf8'), /started: 2026-10-01\nclosed: [\s\S]*## Section: first\n\n\*\*Done:\*\* x\n\n## Section: second\n\n\*Closed /);
});

test('kalfa planner task reconciled marks a closed record once, refuses an open one, and --task names it from another branch', async () => {
	const root = repo();
	await task.run(['start', '--done-when', 'it works', 'goal'], captureIo(root, env));
	await assert.rejects(task.run(['reconciled'], captureIo(root, env)), /Task 'feat-monitoring' is open; close it with kalfa planner task close/);
	assert.equal(await task.run(['close'], captureIo(root, inHarness, '**Done when:** holds — the test closed it.\n')), 0);
	execFileSync('git', ['-C', root, 'checkout', '-q', '-b', 'other']);
	const path = recordIn(root);
	const day = new Date().toLocaleDateString('sv-SE');
	let io = captureIo(root, env);
	assert.equal(await task.run(['reconciled', '--task', 'feat-monitoring'], io), 0);
	assert.deepEqual(io.stdout, [`Task feat-monitoring reconciled: ${path}`]);
	const text = readFileSync(path, 'utf8');
	assert.match(text, new RegExp(`\\nclosed: ${day}\\nclosed-at: .*Z\\nreconciled: ${day}\\nupdated: .*Z\\n---\\n`));
	io = captureIo(root, env);
	assert.equal(await task.run(['reconciled', '--task', 'feat-monitoring'], io), 0);
	assert.deepEqual(io.stdout, [`Task feat-monitoring was reconciled on ${day}`]);
	assert.equal(readFileSync(path, 'utf8'), text, 'a second mark changes nothing');
	await assert.rejects(task.run(['reconciled', '--task', 'nope'], captureIo(root, env)), /no Task Record 'nope'/);
});

test('without a task list the Section is not mapped', async () => {
	const root = repo();
	await task.run(['start', '--done-when', 'it works', 'goal'], captureIo(root, env));
	const io = captureIo(root, env, '**Done:** x\n');
	await section.run(['close', 's'], io);
	assert.deepEqual(io.stdout.slice(1), ['docs saw it']);
});

test('a record in the checkout is refused where git would commit it; one in the Memory home needs nothing of the checkout', async () => {
	const root = repo('schema: 1\n', '');
	assert.equal(await task.run(['start', '--done-when', 'it works', 'goal'], captureIo(root, env)), 0);
	assert.equal(existsSync(oldPlace(root)), false);

	const before = repo('schema: 1\n', '');
	const path = putOldRecord(before, { id: 'old', header: { schema: 1, goal: 'old', status: 'open', started: '2026-10-01' }, sections: [] });
	const text = readFileSync(path, 'utf8');
	await assert.rejects(task.run(['start', '--done-when', 'it works', 'goal'], captureIo(before, env)), /git does not ignore it/);
	await assert.rejects(section.run(['close', 'x', '--task', 'old'], captureIo(before, env, '**Done:** x\n')), /git does not ignore it/);
	assert.equal(readFileSync(path, 'utf8'), text);
});

test('a Task that an agent starts needs a finish line; an old record without one still reads and closes', async () => {
	const root = repo();
	await assert.rejects(task.run(['start', 'goal'], captureIo(root, inHarness)), /give --done-when/);
	putRecord(root, { id: 'feat-monitoring', header: { schema: 1, goal: 'old', status: 'open', started: '2026-10-01' }, sections: [] }, env);
	assert.equal(await task.run(['close'], captureIo(root, env)), 0);
	assert.match(readFileSync(recordIn(root), 'utf8'), /status: closed/);
});

test('a second start on the same branch is refused, --task names another', async () => {
	const root = repo();
	await task.run(['start', '--done-when', 'it works', 'one'], captureIo(root, env));
	await assert.rejects(task.run(['start', '--done-when', 'it works', 'two'], captureIo(root, env)), /Task 'feat-monitoring' is open on this branch already/);
	assert.equal(await task.run(['start', '--done-when', 'it works', 'two', '--task', 'side/quest'], captureIo(root, env)), 0);
	const io = captureIo(root, env);
	await task.run(['list'], io);
	const key = projectKey(root);
	assert.deepEqual(io.stdout, [`feat-monitoring  ${taskShortId(key, 'feat-monitoring')}  open  0 Section(s)  one`, `side-quest  ${taskShortId(key, 'side-quest')}  open  0 Section(s)  two`]);
});

test('--plan must name a Plan page from the repository root', async () => {
	const root = repo();
	await assert.rejects(task.run(['start', '--done-when', 'it works', 'goal', '--plan', 'plan.md'], captureIo(root, env)), /--plan: no file 'plan\.md'/);
	await assert.rejects(task.run(['start', '--done-when', 'it works', 'goal', '--plan', 'docs/log.md'], captureIo(root, env)), /is not a Plan/);
	assert.equal(existsSync(recordIn(root)), false);
});

test('a Section for a Module that is off is refused through main, with exit 1', async () => {
	const root = repo('schema: 1\n');
	await task.run(['start', '--done-when', 'it works', 'goal'], captureIo(root, env));
	const io = captureIo(root, env, '**Done:** x\n**docs.pages:** y\n');
	assert.equal(await main(['section', 'close', 's'], io), 1);
	assert.match(io.stderr.join('\n'), /Module docs is not enabled/);
});

test('the session report lists open Tasks on startup', async () => {
	const { context, base } = await openTask();
	const startup = await sessionStart({ ...base, source: 'startup' }, context);
	assert.match(startup?.context ?? '', /- feat-monitoring: Build the monitoring \(1 Section\(s\)\)\n  Done when: it works\n  Next: render it\./);
	assert.equal(startup?.notice, 'kalfa: Task feat-monitoring open on this branch (after /clear, "continue" loads its brief)');
	assert.equal(await raise('planner', { ...base, source: 'startup' }, context), undefined, 'outside a host session no wake');
});

test('after /clear the user sees the few lines, and the agent gets a pointer, not the brief', async () => {
	const { context, base } = await openTask();
	const clear = await sessionStart({ ...base, source: 'clear', sessionId: 's1' }, context);
	assert.equal(
		clear?.notice,
		[
			'kalfa: Task feat-monitoring: Build the monitoring',
			'  Done when: it works',
			'  Done: proven',
			'  State: proven: the API answers.',
			'  Next: render it.',
			'Type "continue" to load its brief, or give a new task.',
		].join('\n'),
	);
	assert.match(clear?.context ?? '', /^Task feat-monitoring is open on this branch; the user sees it in a few lines\. If the first prompt is a continue word/);
	assert.doesNotMatch(clear?.context ?? '', /Next: render it/);
});

/** The first prompts after a session start, through the Dispatcher, which owns the wakes. */
async function clearedTask() {
	const { root, context, base } = await openTask();
	const start = (sessionId: string) => dispatch({ ...base, source: 'clear', sessionId }, modules, context);
	const prompt = (text: string, sessionId = 's1') => dispatch({ harness: 'fake', cwd: root, name: 'prompt.submit', prompt: text, sessionId }, modules, context);
	return { root, start, prompt };
}

test('the first prompt after /clear: a continue word loads the brief once', async () => {
	const { root, start, prompt } = await clearedTask();
	await start('s1');
	assert.equal(existsSync(wakePath(root, 'prompt.submit', 's1')), true);
	const first = await prompt(' Continue! ');
	assert.match(first.context.join('\n'), /^The user continues Task feat-monitoring\. When the Next waits for the user \(a question, a yes, a test\), ask it[\s\S]*end your turn\. Continue the Task from its record[\s\S]*\nDone when: it works\n[\s\S]*Next: render it\.$/);
	assert.deepEqual(first.notice, ['kalfa: brief of Task feat-monitoring loaded']);
	assert.equal(existsSync(wakePath(root, 'prompt.submit', 's1')), false);
	assert.deepEqual((await prompt('continue')).context, []);
});

test('the first prompt after /clear: any other prompt is a new task and uses up the wake; another session leaves it', async () => {
	const { root, start, prompt } = await clearedTask();
	await start('s1');
	assert.deepEqual((await prompt('fix the login page')).context, []);
	assert.equal(existsSync(wakePath(root, 'prompt.submit', 's1')), false);
	assert.deepEqual((await prompt('continue')).context, []);

	await start('s1');
	await start('s2');
	assert.deepEqual((await prompt('fix the login page', 's2')).context, [], "the other session's first prompt");
	assert.equal(existsSync(wakePath(root, 'prompt.submit', 's1')), true, "it leaves this session's wake");
	assert.match((await prompt('continue')).context.join('\n'), /^The user continues Task feat-monitoring/);
});

test("a worker's result that comes first after /clear leaves the wake for the user's continue word", async () => {
	const { start, prompt } = await clearedTask();
	await start('s1');
	const result = 'kalfa worker result 1a2b3c4d: Task feat-other closed, Done when holds: x.';
	for (const _ of ['it comes', 'a second one']) assert.deepEqual((await prompt(result)).context, []);
	assert.match((await prompt('continue')).context.join('\n'), /^The user continues Task feat-monitoring/);
	assert.deepEqual((await prompt('continue')).context, [], 'once');
});

for (const source of ['compact', 'fork'] as const) {
	test(`after ${source} the brief loads at once, with no brief`, async () => {
		const { context, base } = await openTask();
		const result = await sessionStart({ ...base, source }, context);
		assert.match(result?.context ?? '', /^Continue the Task[\s\S]*\nDone when: it works\n[\s\S]*Next: render it\.$/);
		assert.equal(result?.notice, 'kalfa: brief of Task feat-monitoring loaded again');
		assert.equal(await raise('planner', { ...base, source }, context), undefined, 'no wake: the brief is loaded already');
	});
}

test('the continue words, and the long form a Reset types', () => {
	for (const yes of ['continue', 'C', 'go  on.', ' Continue!\n', 'continue: Task t (kalfa)', continuePrompt('feat-x', '/home/o/kalfa')]) assert.equal(isContinueWord(yes), true, yes);
	for (const no of ['continue with the login page', 'cont', 'go', '', 'continue:', 'c: x']) assert.equal(isContinueWord(no), false, no);
	assert.equal(continuePrompt('feat-x', '/home/o/kalfa'), 'continue: Task feat-x (kalfa)');
	for (const line of SENDER_LINES) {
		for (const yes of ['continue', 'Go on.', continuePrompt('feat-x', '/home/o/kalfa')]) assert.equal(isContinueWord(`${yes}\n\n${line}`), true, `${yes}, ${line}`);
		for (const no of [`continue with the login page\n\n${line}`, `continue\n\n${line}\n\nand merge it`, `continue\n${line}`]) assert.equal(isContinueWord(no), false, no);
	}
	for (const no of ['continue\n\nand merge it', 'continue\n\nSent by hand', "continue\n\nThis is not by the user in booster's window."]) assert.equal(isContinueWord(no), false, no);
	assert.equal(continuePrompt('', '/home/o/kalfa'), 'continue', 'no Task: the plain word');
});

/** The environment of a booster session, with a HOME of its own. */
const booster = (id: string, home = tempDir()) => ({ HOME: home, BOOSTER_SESSION_ID: id, BOOSTER_SOCKET: '/run/booster.sock' });
const hostOf = (id: string) => ({ host: 'booster' as const, id });

test('the Task commands write the line of work of a host session; outside a host they write none', async () => {
	const root = repo();
	const env = booster('b1');
	const line = () => {
		const { task: id, repo: where } = readLine(env, hostOf('b1')) ?? {};
		return { id, where };
	};
	await task.run(['start', '--done-when', 'it works', 'Build'], captureIo(root, env));
	assert.deepEqual(line(), { id: 'feat-monitoring', where: root });
	await task.run(['start', '--done-when', 'it works', 'Other', '--task', 'other'], captureIo(root, env));
	await section.run(['close', 'one', '--task', 'feat-monitoring'], captureIo(root, env, '**Done:** x\n'));
	assert.deepEqual(line(), { id: 'feat-monitoring', where: root }, 'the last Task the session wrote to');
	await task.run(['close', '--task', 'other'], captureIo(root, env, '**Done when:** holds — shown\n'));
	assert.deepEqual(line(), { id: 'other', where: root }, 'a close too');
	const outside = { HOME: tempDir() };
	await task.run(['start', '--done-when', 'it works', 'Third', '--task', 'third'], captureIo(root, outside));
	assert.deepEqual(recentLines(outside, 5), []);
});

test('after /clear a host session goes on with its own line of work: a closed Task in another repository', async () => {
	const env = booster('b1');
	const other = repo();
	await task.run(['start', '--done-when', 'it works', 'Build the monitoring'], captureIo(other, env));
	await task.run(['close'], captureIo(other, env, '**Done:** built.\n**Done when:** holds — it renders\n**Next:** Slice 2: the alerts.\n'));
	// The session's folder is another repository, whose branch has no Task.
	const here = repo();
	const context = { project: { root: here, file: undefined }, machine: machineWith(), env, capabilities: new Set<never>() };
	const start = await dispatch({ harness: 'fake', cwd: here, name: 'session.start', source: 'clear', sessionId: 's2' }, modules, context);
	assert.match(noticesOf(start).join('\n'), new RegExp(`^kalfa: Task feat-monitoring: Build the monitoring\\n[\\s\\S]*  Next: Slice 2: the alerts\\.\\n  Repository: ${other}\\nType "continue" to load its brief`));
	assert.match(start.context.join('\n'), /^Task feat-monitoring is the line of work of this session, closed in \//);
	const first = await dispatch({ harness: 'fake', cwd: here, name: 'prompt.submit', prompt: continuePrompt('feat-monitoring', other), sessionId: 's2' }, modules, context);
	assert.match(first.context.join('\n'), new RegExp(`^The user continues after Task feat-monitoring, which is closed\\. Its repository is ${other}, not this session's folder[\\s\\S]*Go on with the work its Next names[\\s\\S]*\\nNext: Slice 2: the alerts\\.$`));
	assert.deepEqual(first.notice, ['kalfa: brief of Task feat-monitoring loaded']);
});

test('"continue" in a host session with no line of its own lists the lines of the other sessions, and with none says so', async () => {
	const home = tempDir();
	const env = booster('b3', home);
	const { root } = await openTask({ HOME: home });
	const context = { project: { root, file: undefined }, machine: machineWith(), env, capabilities: new Set<never>() };
	const firstPrompt = async (sessionId: string) => {
		const start = await dispatch({ harness: 'fake', cwd: root, name: 'session.start', source: 'startup', sessionId }, modules, context);
		assert.deepEqual(noticesOf(start).filter((n) => n.includes('continue"')).length, 1, 'only the open Tasks line names it');
		return (await dispatch({ harness: 'fake', cwd: root, name: 'prompt.submit', prompt: 'continue', sessionId }, modules, context)).context.join('\n');
	};
	assert.match(await firstPrompt('s1'), /no session on this machine has a line of work\. Do not guess it: ask the user[\s\S]*transcripts are a fallback/);

	writeLine(env, hostOf('b1'), { task: 'feat-monitoring', repo: root }, Date.now() - 2 * 3_600_000);
	writeLine(env, hostOf('b2'), { task: 'gone', repo: root }, Date.now());
	const listed = await firstPrompt('s2');
	assert.match(listed, /^The user typed "continue" in a session with no line of work of its own[\s\S]*ask which one to continue[\s\S]*transcripts are a fallback/);
	assert.match(listed, /\n- [^:]+: Task feat-monitoring \(open\), written 2 hours ago by session booster-b1; Next: render it\.$/);
	assert.doesNotMatch(listed, /gone/, 'a line whose record is gone is left out');

	// Its own line, once it has one: the brief, after a start too.
	writeLine(env, hostOf('b3'), { task: 'feat-monitoring', repo: root });
	assert.match(await firstPrompt('s3'), /^The user continues Task feat-monitoring\. When the Next waits for the user[\s\S]*Continue the Task from its record/);
});

/** A repository of Agent tools with a Task open in it, on a machine whose booster starts workers. */
async function agentRepo() {
	const root = repo();
	execFileSync('git', ['-C', root, 'remote', 'add', 'origin', 'git@github.com:o/tools.git']);
	const home = tempDir();
	mkdirSync(memoryHome({ HOME: home }), { recursive: true });
	writeFileSync(registryPath(memoryHome({ HOME: home })), 'schema: 1\nagents:\n  tools:\n    store: github.com/o/tools\n');
	const bin = tempDir();
	writeFileSync(join(bin, 'booster'), '#!/bin/sh\nexit 1\n', { mode: 0o755 });
	await task.run(['start', '--done-when', 'it works', 'Build the monitoring'], captureIo(root, booster('b1', home)));
	await section.run(['close', 'proven'], captureIo(root, booster('b1', home), '**Done:** x\n**Next:** Slice 2: the alerts.\n'));
	/** The text a continue word brings after /clear in a session with the role `role`. */
	const goOn = async (role: string | undefined, { id = 'b1', path = bin, on = ['agents'] } = {}) => {
		const env = { ...booster(id, home), PATH: path, KALFA_AGENT_ROLE: role };
		const context = { project: { root, file: undefined }, machine: machineWith({ modules: ['planner', ...on] }), env, capabilities: new Set<never>() };
		await dispatch({ harness: 'fake', cwd: root, name: 'session.start', source: 'clear', sessionId: 's1' }, modules, context);
		return (await dispatch({ harness: 'fake', cwd: root, name: 'prompt.submit', prompt: 'continue', sessionId: 's1' }, modules, context)).context.join('\n');
	};
	return { root, home, goOn };
}

test('a main session, or one with no role, goes on by giving the Next to a worker; a worker goes on with its own Task', async () => {
	const { root, home, goOn } = await agentRepo();
	const byWorker = /Go on with the work its Next names, but keep this session free: give that work, whatever its kind, to a worker session \(kalfa agents worker; [^)]*\), then end your turn\. When the Next waits for the user/;
	const itself = /^The user continues Task feat-monitoring\. When the Next waits for the user[\s\S]*Continue the Task from its record/;
	for (const role of ['main', undefined]) {
		const text = await goOn(role);
		assert.match(text, /^The user continues Task feat-monitoring\. Go on with/);
		assert.match(text, byWorker);
		assert.match(text, /\nNext: Slice 2: the alerts\.$/, 'the brief comes with it');
		assert.doesNotMatch(text, /Continue the Task from its record/);
	}
	for (const role of ['worker', 'request']) {
		const text = await goOn(role);
		assert.match(text, itself);
		assert.doesNotMatch(text, /kalfa agents worker/);
	}
	// Where kalfa agents worker cannot run, the session goes on with the work itself.
	assert.match(await goOn('main', { path: tempDir() }), itself);
	assert.match(await goOn(undefined, { on: [] }), itself);

	await task.run(['close'], captureIo(root, booster('b1', home), '**Done when:** holds — it renders\n**Next:** Slice 3: the logs.\n'));
	const closed = await goOn('main');
	assert.match(closed, /^The user continues after Task feat-monitoring, which is closed\. Go on with/);
	assert.match(closed, byWorker);
	assert.doesNotMatch(closed, /kalfa planner task start/);
	assert.match(await goOn('worker'), /Go on with the work its Next names; when that is new work, start its Task \(kalfa planner task start\)/);
});

test('"continue" in a main session with no line of work: the line the user chooses goes to a worker', async () => {
	const { root, goOn } = await agentRepo();
	// The branch's open Task would be what the session goes on with.
	execFileSync('git', ['-C', root, 'checkout', '-q', '-b', 'main-view']);
	assert.match(await goOn('main', { id: 'b2' }), /ask which one to continue; then read its brief \([^)]*\)\. Keep this session free: give what its Next names to a worker session \(kalfa agents worker\), unless a live session works on it\./);
	assert.doesNotMatch(await goOn('worker', { id: 'b3' }), /kalfa agents worker/);
});

test('before a compaction the summary is told what the Task needs: goal, finish line, Decisions, Next', async () => {
	const { root, context } = await openTask();
	await section.run(['close', 'chose'], captureIo(root, env, '**Done:** y\n**Decisions:** Grafana, not Kibana.\n**Next:** wire the alerts.\n'));
	const event = { harness: 'fake', cwd: root, name: 'compact.before' as const, trigger: 'auto' };
	const focus = await raise('planner', event, context);
	assert.match(focus?.context ?? '', /^This session works on kalfa Task feat-monitoring \(record: .*feat-monitoring\.md\)\. Keep these in the summary/);
	assert.match(focus?.context ?? '', /\n- Goal: Build the monitoring\n- Done when: it works\n- Sections closed: proven; chose\n- Decisions:\n {2}chose:\n {4}Grafana, not Kibana\.\n- Next: wire the alerts\.\n/);
	assert.equal(await raise('planner', { ...event, subagent: true }, context), undefined, "a subagent's compaction is its own");
});

test('the compact focus keeps the newest Decisions when they do not all fit', () => {
	const big = 'x'.repeat(2500);
	const sections = ['one', 'two', 'three'].map((title) => ({ title, parts: new Map([['Done', 'd'], ['Decisions', `${title} ${big}`]]) }));
	const record = { id: 't', path: '/r/t.md', header: { schema: 1 as const, goal: 'g', status: 'open' as const, started: '2026-11-12' }, sections };
	const focus = compactFocus(record);
	assert.ok(focus.length <= COMPACT_FOCUS_MAX, `${focus.length} > ${COMPACT_FOCUS_MAX}`);
	assert.doesNotMatch(focus, / {2}one:/);
	assert.match(focus, / {2}two:[\s\S]* {2}three:/);
	assert.match(focus, /- Next: not recorded/);
});

test('the compact focus stays under its limit with texts of 5,000 characters, and kalfa planner task list shows the start of a goal', async () => {
	const long = 'a long text '.repeat(420);
	const sections = Array.from({ length: 30 }, (_, n) => ({ title: `Section ${n} with a title of some length that fills the list`, parts: new Map([['Done', 'd'], ['Decisions', `${n} decided`], ['Next', long]]) }));
	const header = { schema: 1 as const, goal: `The goal, ${long}`, 'done-when': `It holds, ${long}`, status: 'open' as const, started: '2026-11-12' };
	const focus = compactFocus({ id: 't', path: '/r/t.md', header, sections });
	assert.ok(focus.length <= COMPACT_FOCUS_MAX, `${focus.length} > ${COMPACT_FOCUS_MAX}`);
	assert.match(focus, /\n- Goal: The goal, .*…\n- Done when: It holds, .*…\n- Sections closed: Section 0 .* …\n- Decisions:\n[^]* {4}29 decided\n- Next: a long text .* …\n/);

	const { root } = await openTask();
	putRecord(root, { id: 'long-goal', header, sections: [] }, env);
	const io = captureIo(root, env);
	await task.run(['list'], io);
	assert.match(io.stdout.join('\n'), /^long-goal {2}\w{4} {2}open {2}0 Section\(s\) {2}The goal, .{150,240}…$/m);
});

test('after a compaction the summary is the Task\'s newest handoff; only the newest few are kept', async () => {
	const { root, context } = await openTask();
	const after = (summary: string) => raise('planner', { harness: 'fake', cwd: root, name: 'compact.after', trigger: 'manual', summary, sessionId: 's1' }, context);
	const result = await after('## 1. Primary request\nBuild it.');
	assert.match(result?.notice ?? '', /^kalfa: handoff of Task feat-monitoring saved \(manual compaction\): .*\/checkpoints\/feat-monitoring\/\d{8}T\d{6}Z-manual\.md$/);
	const last = lastHandoff(root, 'feat-monitoring', env);
	assert.equal(last?.summary, '## 1. Primary request\nBuild it.');
	assert.equal(last?.trigger, 'manual');
	assert.equal(last?.session, 's1');
	assert.equal(await after('  '), undefined, 'an empty summary is not kept');

	const dir = join(taskStore(root, env).checkpoints, 'feat-monitoring');
	for (let i = 0; i < HANDOFFS_KEPT + 2; i++) writeHandoff(root, { task: 'feat-monitoring', trigger: 'auto', at: `2030-01-01T00:00:0${i}.000Z`, summary: `n${i}` }, env);
	assert.equal(readdirSync(dir).length, HANDOFFS_KEPT);
	assert.equal(lastHandoff(root, 'feat-monitoring', env)?.summary, `n${HANDOFFS_KEPT + 1}`);
});

test('a compaction on a branch without an open Task does nothing', async () => {
	const root = repo();
	const context = { project: { root, file: undefined }, machine: machineWith(), env, capabilities: new Set<never>() };
	assert.equal(await raise('planner', { harness: 'fake', cwd: root, name: 'compact.before', trigger: 'auto' }, context), undefined);
	assert.equal(await raise('planner', { harness: 'fake', cwd: root, name: 'compact.after', trigger: 'auto', summary: 's' }, context), undefined);
	assert.equal(existsSync(taskStore(root, env).checkpoints), false);
});

test('the session report puts the open Plans before the Tasks, and a broken glob is a notice', async () => {
	const root = repo("schema: 1\nplans: ['docs/**/*.md', 'nowhere/*.md']\n");
	await task.run(['start', '--done-when', 'it works', 'Build the monitoring', '--plan', 'docs/plan.md'], captureIo(root, env));
	const context = { project: { root, file: { schema: 1 as const, modules: [], plans: ['docs/**/*.md', 'nowhere/*.md'], settings: {} } }, machine: machineWith(), env, capabilities: new Set<never>() };
	const result = await sessionStart({ cwd: root, source: 'startup' }, context);
	assert.match(
		result?.context ?? '',
		/^Open Plans in this repository \(kalfa planner plan list\):\n- Monitoring \(active, 1 of 2 steps done; docs\/plan\.md\)\n  Next: Render\n\nOpen Tasks/,
	);
	assert.equal(result?.notice, `kalfa: 1 open Plan · Task feat-monitoring open on this branch (after /clear, "continue" loads its brief)\nkalfa: Plans: plans glob 'nowhere/*.md' matches no file`);
});

test('a repository without Plans or Tasks gets the way to start a Task alone', async () => {
	const root = repo();
	const context = { project: { root, file: { schema: 1 as const, modules: [], plans: [], settings: {} } }, machine: machineWith(), env, capabilities: new Set<never>() };
	const { context: says, notice } = await sessionStart({ cwd: root, source: 'startup' }, context);
	assert.match(says ?? '', /^Tasks \(kalfa planner\): start one with `kalfa planner task start/);
	assert.equal(notice, undefined);
});

test('section close hands the handlers the session the harness names and --switch (or its older name --go-on); --keep and --wait still parse and change nothing', async () => {
	const seen: unknown[] = [];
	const spy = { name: 'docs', handlers: { 'section.close': (event: unknown) => void seen.push(event) } };
	const withSession = new Map([['fake', { ...fakeAdapter, currentSession: (env: NodeJS.ProcessEnv) => env.FAKE_SESSION }]]);
	const close = sectionCommand(withSession, registry(coreModule, ownModule('planner'), spy));
	const root = repo();
	await task.run(['start', '--done-when', 'it works', 'Build'], captureIo(root, inHarness));
	const io = () => captureIo(root, { ...inHarness, FAKE_SESSION: 's9' }, '**Done:** x\n');
	await close.run(['close', 'one', '--switch'], io());
	await close.run(['close', 'two', '--go-on'], io());
	await close.run(['close', 'three', '--switch', '--wait'], io());
	await close.run(['close', 'four', '--keep'], io());
	await close.run(['close', 'five'], io());
	const fields = (e: unknown) => {
		const { sessionId, switch: workSwitch, ...rest } = e as { sessionId?: string; switch?: boolean; wait?: boolean };
		return [sessionId, workSwitch, 'wait' in rest];
	};
	assert.deepEqual(seen.map(fields), [['s9', true, false], ['s9', true, false], ['s9', true, false], ['s9', undefined, false], ['s9', undefined, false]]);
	await assert.rejects(close.run(['close', 'x', '--keep', '--switch'], io()), /--keep cannot go with --switch/);
	assert.equal(seen.length, 5, 'a refused close raises nothing');
	await assert.rejects(close.run(['close', 'six', '--no-reset', '4'], captureIo(root, inHarness, '**Done:** x\n')), /Unknown option '--no-reset'/);
});
