// Work from a marked Note (`--note`, ADR 0005) against a fake host: what the Task
// and the first prompt get from it, how the Note is tied to the Task, what is
// refused with nothing started, and what an autonomous session is told.
import assert from 'node:assert/strict';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { UsageError } from '../../src/cli/command.ts';
import type { NoteJson } from '../../src/cli/json.ts';
import type { AgentHost } from '../../src/core/agent-host.ts';
import { KalfaError } from '../../src/core/errors.ts';
import type { CoreEvent } from '../../src/core/events.ts';
import { commitHome } from '../../src/core/memory/home.ts';
import { memoryHome } from '../../src/core/memory/homes.ts';
import { registryPath } from '../../src/core/agents.ts';
import { settingsPath } from '../../src/core/settings.ts';
import { readRecord } from '../../src/core/task-store.ts';
import { document, runNote } from '../../test/note-fixtures.ts';
import { agentEnv, cli, handlerContext, HERE, named, orchestrator, ownArgs, ownMachine, promptsOf, worker } from '../../test/request-fixtures.ts';
import { autonomousLines } from './autonomous.ts';
import { sessionStartHandler } from './handlers.ts';
import { orchestratorPrompt } from './orchestrator.ts';
import { NAMED_WORKER_LINE, namedWorkerPrompt, workerPrompt } from './worker.ts';

const KEY = 'github.com/o/infra';
const WORK = { goal: 'Make it\n dark', doneWhen: 'It is dark', kind: 'small' };
const starter = named('i1');

/** The machine of Agent infra, whose repository is open to autonomous work, with the marked Note aa01 of it. */
async function marked(fields: object = WORK) {
	const setup = ownMachine();
	const home = memoryHome(setup.base);
	const path = registryPath(home);
	const setRegistry = (change: (text: string) => string) => commitHome(home, { write: [{ path, text: change(readFileSync(path, 'utf8')) }] }, 'the registry');
	const apply = async (...changes: object[]): Promise<NoteJson[]> => {
		const { code, out, err } = await runNote(setup.infra, setup.base, ['apply', '--operator', '--json'], document(changes));
		assert.equal(code, 0, err);
		return JSON.parse(out).notes;
	};
	const get = async (id = 'aa01'): Promise<NoteJson> => JSON.parse((await runNote(setup.infra, setup.base, ['show', id, '--json'])).out).note;
	const set = async (change: object, id = 'aa01') => (await apply({ change: id, base: (await get(id)).version, set: change }))[0]!;
	await apply({ add: { id: 'aa01', key: KEY, title: 'Dark', ...fields } });
	setRegistry((text) => text.replace(`store: ${KEY}\n`, `store: ${KEY}\n    autonomous: true\n`));
	await set({ mode: 'autonomous' });
	const start = (args: string[], host: AgentHost = setup.host) => worker(setup.infra, setup.main, ['--note', 'aa01', ...args], host);
	const nothingStarted = async (before: NoteJson) => {
		assert.deepEqual(setup.calls, []);
		assert.equal(existsSync(join(setup.repo.dir, 'proj.worktrees')), false);
		assert.deepEqual(await get(), before);
	};
	return { ...setup, root: setup.repo.main, home, apply, get, set, setRegistry, start, nothingStarted };
}

test('a worker with a branch gets the goal, the Done when, the kind and the mode from the Note, which is tied to the Task and stays in the inbox', async () => {
	const { base, calls, get, root, start, worktree } = await marked();
	const before = await get();
	assert.equal((await start(['--branch', 'feat/own'])).error, undefined);
	const { header } = readRecord(root, 'feat-own', base)!;
	assert.deepEqual([header.goal, header['done-when'], header.kind, header.mode, header.starter, header.status], ['Make it dark', 'It is dark', 'small', 'autonomous', starter, 'open']);
	assert.deepEqual(calls, [['start', worktree, 'infra', 'worker', workerPrompt('infra', { starter }, 'feat-own', 'feat/own', { kind: 'small', mode: 'autonomous', card: { id: 'aa01' } })]]);
	const { version: _was, ...note } = before;
	const { version: _is, ...after } = await get();
	assert.deepEqual(after, { ...note, task: { id: 'feat-own' } }, 'neither its state nor its mark changes');
});

test('a named worker and an orchestrator start from a Note too', async () => {
	const words = { kind: 'small', mode: 'autonomous', card: { id: 'aa01' } } as const;
	const one = await marked();
	assert.equal((await one.start(['--name', 'why-slow'])).error, undefined);
	assert.deepEqual(one.calls, [['start', one.root, 'infra', 'worker', namedWorkerPrompt('infra', { starter }, 'why-slow', words)]]);
	assert.deepEqual((await one.get()).task, { id: 'why-slow' });
	const two = await marked();
	const { out, error } = await orchestrator(two.infra, two.main, ['--note', 'aa01', '--name', 'both-tools'], two.host);
	assert.equal(error, undefined);
	assert.match(out, /It is autonomous, so it asks the Operator nothing\. Its Task close tells/);
	assert.deepEqual(two.calls, [['start', two.root, 'infra', 'orchestrator', orchestratorPrompt('infra', starter, 'both-tools', words)]]);
	assert.deepEqual([(await two.get()).task, readRecord(two.root, 'both-tools', two.base)!.header.mode], [{ id: 'both-tools' }, 'autonomous']);
});

test('the first prompt says what does not hold, in one line, and a guided one is as it was', () => {
	const prompt = workerPrompt('infra', { starter }, 'feat-own', 'feat/own', { mode: 'autonomous', card: { id: 'aa01' } });
	assert.ok(!prompt.includes('\n'));
	for (const says of [/kalfa planner note show aa01/, /Ask them nothing/, /--end design/, /--end stopped --reason <reason>/, /payment, infrastructure, install, secret, data-loss, unclear-goal, failed/, /in the skill worker/, /in the skill design-by-kind/, /in the rules/, /writes no second Note/, /Alternative:/]) assert.match(prompt, says);
	assert.match(orchestratorPrompt('infra', starter, 'both', { mode: 'autonomous' }), /in the skill orchestrator .* Every other rule holds/);
	assert.deepEqual(autonomousLines(undefined, 'worker'), []);
	assert.doesNotMatch(workerPrompt('infra', { starter }, 'feat-own', 'feat/own'), /autonomous|planner note show/);
});

test('a start is refused with nothing started where the Note may not start one', async () => {
	const cases: [string, (setup: Awaited<ReturnType<typeof marked>>) => unknown, RegExp][] = [
		['no mark', ({ set }) => set({ mode: null }), /^aa01: it is not marked as autonomous/],
		['a closed project', ({ setRegistry }) => setRegistry((text) => text.replace('    autonomous: true\n', '')), /^aa01: github\.com\/o\/infra is closed to autonomous work; the Operator opens it: kalfa agents change infra --autonomous open$/],
		['a Task already', ({ set }) => set({ task: { id: 'feat-other' } }), /^aa01: it has a Task already: feat-other$/],
		['a Task of another repository', ({ set }) => set({ task: { id: 'feat-own', key: 'github.com/o/app' } }), /^aa01: it has a Task already: feat-own \(github\.com\/o\/app\)$/],
		['no goal, no line, no kind', ({ set }) => set({ goal: null, doneWhen: null, kind: null }), /^aa01: it cannot start before it has a goal and a Done when and a kind of work/],
		['closed', ({ set }) => set({ state: 'done', result: 'So' }), /^aa01: only a Note in the inbox starts, and this one is done$/],
	];
	for (const [what, change, says] of cases) {
		const setup = await marked();
		await change(setup);
		const before = await setup.get();
		for (const args of [['--branch', 'feat/own'], ['--name', 'feat-own']]) assert.match((await setup.start(args)).error ?? '', says, what);
		await setup.nothingStarted(before);
		assert.equal(readRecord(setup.root, 'feat-own', setup.base), undefined, what);
	}
	assert.match((await (await marked()).start(['--note', 'zz99', '--name', 'x'])).error ?? '', /^no Note zz99 here/);
});

test('only the machine of the mark starts it, and only for a project of its Agent', async () => {
	const setup = await marked();
	const before = await setup.get();
	const settings = settingsPath(setup.base);
	const text = readFileSync(settings, 'utf8');
	writeFileSync(settings, text.replace(`machine: ${HERE}`, 'machine: desk'));
	assert.match((await setup.start(['--name', 'x'])).error ?? '', /^aa01: it was marked on one, which is the machine that starts it; to start it on desk, the Operator marks it here$/);
	writeFileSync(settings, text);
	setup.setRegistry((registry) => registry.replace('store: github.com/o/app\n', 'store: github.com/o/app\n    autonomous: true\n'));
	const [other] = await setup.apply({ add: { id: 'bb02', key: 'github.com/o/app', title: 'Of the app', ...WORK, mode: 'autonomous' } });
	assert.equal(other!.mode!.is, 'autonomous');
	assert.match((await setup.start(['--note', 'bb02', '--name', 'x'])).error ?? '', /^bb02: it is of github\.com\/o\/app, and a session of Agent infra starts the work of github\.com\/o\/infra alone$/);
	await setup.nothingStarted(before);
});

test('what the Note says is not given beside it: a wrong command line', async () => {
	const { base, infra, main, host, calls } = await marked();
	const wrong = [['Do', 'this'], ['--done-when', 'x'], ['--kind', 'small'], ['--here']];
	for (const more of wrong) {
		await assert.rejects(throwing(worker(infra, main, ['--note', 'aa01', '--name', 'x', ...more], host)), /--note|--here/, more.join(' '));
		await assert.rejects(throwing(orchestrator(infra, main, ['--note', 'aa01', '--name', 'x', ...more], host)), /--note|--here/, more.join(' '));
	}
	for (const args of [['--note', 'aa01', '--for', 'a-request', '--name', 'x'], ['--note', ' ', '--name', 'x'], ['--note', 'aa01']]) await assert.rejects(throwing(worker(infra, main, args, host)), UsageError, args.join(' '));
	assert.deepEqual([calls, readRecord(infra, 'x', base)], [[], undefined]);

	/** The fixture makes a refusal of a command an answer; here it is thrown again. */
	async function throwing(run: Promise<{ error?: string }>) {
		const { error } = await run;
		if (error !== undefined) throw new UsageError(error);
	}
});

test('after a refusal of the session host the same command goes on with the Task that the Note names, and another one is refused', async () => {
	const setup = await marked();
	const { base, get, host, root, start } = setup;
	const down: AgentHost = { ...host, start: () => { throw new KalfaError('booster is full'); } };
	assert.match((await start(['--branch', 'feat/own'], down)).error ?? '', /booster is full/);
	assert.deepEqual((await get()).task, { id: 'feat-own' });
	assert.equal(readRecord(root, 'feat-own', base)!.header.status, 'open');
	assert.match((await start(['--branch', 'feat/two'])).error ?? '', /^aa01: it has a Task already: feat-own$/);
	assert.equal(readRecord(root, 'feat-two', base), undefined);
	const { out, error } = await start(['--branch', 'feat/own']);
	assert.equal(error, undefined);
	assert.match(out, /Task feat-own exists for this work: using it/);
	assert.match(promptsOf(setup.calls)[0]!, /This Task is autonomous/);
	assert.equal(setup.calls.length, 1);
});

test('a Task of that name which is of other work is refused, and the Note is not tied to it', async () => {
	const { get, host, infra, main, start } = await marked();
	assert.equal((await worker(infra, main, ownArgs('feat/own'), host)).error, undefined);
	assert.match((await start(['--branch', 'feat/own'])).error ?? '', /^aa01: Task 'feat-own' exists and is of other work; give another --branch or --name$/);
	assert.equal((await get()).task, undefined);
});

test('a session of an autonomous Task is told so at each start, and the workers of an autonomous orchestrator are autonomous with no option', async () => {
	const { base, host, infra, main, root, sessions, calls } = await marked();
	assert.equal((await orchestrator(infra, main, ['--note', 'aa01', '--name', 'both-tools'], host)).error, undefined);
	const own = agentEnv(base, sessions.at(-1)!.id, 'orchestrator');
	const event: CoreEvent = { name: 'session.start', source: 'startup', session: 's', cwd: root } as never;
	const told = async (env: NodeJS.ProcessEnv) => (await sessionStartHandler(() => host)(event, handlerContext(root, env)))?.context ?? '';
	const asks = /Ask the Operator in this session for what needs them/;
	const orchestrators = await told(own);
	assert.match(orchestrators, /orchestrator session of Agent infra/);
	assert.doesNotMatch(orchestrators, asks);
	assert.ok(orchestrators.endsWith(autonomousLines('autonomous', 'orchestrator').join('\n')));

	calls.length = 0;
	assert.equal((await worker(root, own, ['--name', 'part', 'Do', 'a part', '--done-when', 'it is there'], host)).error, undefined);
	assert.equal(readRecord(root, 'part', base)!.header.mode, 'autonomous');
	assert.match(promptsOf(calls)[0]!, /This Task is autonomous/);
	const part = agentEnv(base, sessions.at(-1)!.id, 'worker');
	assert.ok((await told(part)).endsWith([NAMED_WORKER_LINE, ...autonomousLines('autonomous', 'worker')].join('\n')));

	assert.equal((await worker(infra, main, ['--name', 'guided', 'Do', 'it', '--done-when', 'it is there'], host)).error, undefined);
	assert.ok((await told(agentEnv(base, sessions.at(-1)!.id, 'worker'))).endsWith(NAMED_WORKER_LINE));
	assert.equal(readRecord(root, 'guided', base)!.header.mode, undefined);
});

test('the result that the starter gets names the end', async () => {
	const { base, host, root, sessions, calls, start } = await marked();
	assert.equal((await start(['--name', 'why-slow'])).error, undefined);
	const own = agentEnv(base, sessions.at(-1)!.id, 'worker');
	calls.length = 0;
	const { error } = await cli(host, root, own, ['task', 'close', '--end', 'stopped', '--reason', 'secret'], '**Done:** x\n**Decisions:** none\n**Done when:** not met — it needs a key\n');
	assert.equal(error, undefined);
	assert.match(JSON.stringify([calls, sessions]), /not met, stopped: secret/);
});
