// The guided Task of a Note (modules/planner/note-task.ts): the two are one piece
// of work from the start to the end, on any harness.
import assert from 'node:assert/strict';
import { type ChildProcess, spawn } from 'node:child_process';
import { existsSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { taskCommand } from '../modules/planner/commands/task.ts';
import type { TaskDetailJson } from '../modules/planner/json.ts';
import { ROLE_ENV } from '../src/core/session-env.ts';
import { memoryHome } from '../src/core/memory/homes.ts';
import { loadProject } from '../src/core/project.ts';
import { readRecord } from '../src/core/task-store.ts';
import { coreModule } from '../src/modules/core.ts';
import { fakeAdapter, handlerContext, ownModule, raise, registry } from './fakes.ts';
import { captureIo, tempDir } from './helpers.ts';
import { stateOf } from './homes-fixtures.ts';
import { homeWith, inProject, noteMachine, rawCard } from './note-fixtures.ts';

const KEY = 'github.com/o/shop';
const OTHER = 'github.com/o/other';

/** An agent's shell; without it the command is run by the user. */
const AGENT = { KALFA_FAKE_HARNESS: '1' };
const HOLDS = '**Done when:** holds — seen.\n';
const NOT_MET = '**Done when:** not met — it is two.\n';

/** What runs at the close of a Task, which a test can set. */
let atClose: (() => void) | undefined;
const watching = { ...coreModule, handlers: { ...coreModule.handlers, 'task.close': () => void atClose?.() } };
const command = taskCommand(new Map([['fake', fakeAdapter]]), registry(watching, ownModule('planner')));

async function world() {
	const machine = noteMachine([KEY, OTHER]);
	const { env, shop, json, apply, outside } = machine;
	const run = async (args: string[], stdin = '', more: NodeJS.ProcessEnv = {}, cwd = shop) => {
		const io = captureIo(cwd, { ...env, ...more }, stdin);
		assert.equal(await command.run(args, io), 0);
		return io;
	};
	const task = async (...of: Parameters<typeof run>): Promise<string[]> => (await run(...of)).stdout;
	const start = async (args: string[], cwd = shop): Promise<TaskDetailJson> => JSON.parse((await task(['start', ...args, '--json'], '', {}, cwd)).join('\n')).task;
	const get = async (id: string) => (await json(outside, ['show', id])).note;
	const add = async (note: object) => (await apply([{ add: { id: 'aa01', key: KEY, ...note } }])).notes[0]!;
	/** What the session start says of the Notes, up to the list. */
	const told = async () => (await raise('planner', { name: 'session.start', harness: 'fake', cwd: shop, source: 'startup' }, { ...handlerContext([]), project: loadProject(shop), env }))?.context?.split(' The list')[0];
	return { ...machine, run, task, start, get, add, told };
}

test('a Note becomes a Task with its goal, its finish line, its kind and its text, and names it from then on', async () => {
	const { start, get, add } = await world();
	await add({ title: 'The menu jumps', words: [{ text: 'The menu jumps\nOn a phone,\n## and only there' }], body: 'Since the redesign.', doneWhen: 'it stands still', kind: 'small' });
	const task = await start(['--note', 'aa01']);
	assert.deepEqual([task.id, task.goal, task.doneWhen, task.kind, task.status], ['the-menu-jumps', 'The menu jumps', 'it stands still', 'small', 'open']);
	assert.equal(task.live?.notes, 'The menu jumps\nOn a phone,\n## and only there\n\nSince the redesign.');
	const note = await get('aa01');
	assert.deepEqual([note.state, note.task], ['inbox', { id: 'the-menu-jumps' }]);
});

test('the words of a raw Note are its goal, and a goal and a finish line on the command line come before its own', async () => {
	const { start, add, apply } = await world();
	await add({ words: [{ text: 'Fix the login' }] });
	const raw = await start(['--note', 'aa01']);
	assert.deepEqual([raw.goal, raw.doneWhen, raw.live?.notes], ['Fix the login', undefined, undefined]);
	await apply([{ add: { id: 'aa02', key: KEY, title: 'Dark', goal: 'Dark mode', doneWhen: 'it is dark' } }]);
	const named = await start(['A dark theme', '--note', 'aa02', '--done-when', 'both are there', '--task', 'dark']);
	assert.deepEqual([named.id, named.goal, named.doneWhen], ['dark', 'A dark theme', 'both are there']);
});

test('a long text is cut in the Task, which says where the whole is', async () => {
	const { start, add } = await world();
	await add({ title: 'Long', words: [{ text: 'word '.repeat(3000) }] });
	const notes = (await start(['--note', 'aa01'])).live?.notes;
	assert.ok(notes!.length < 4100);
	assert.match(notes!, /…\n\(whole: kalfa planner note show aa01\)$/);
});

test('one Note starts one Task, and what may not start writes nothing', async () => {
	const { task, start, add, apply, env, shop } = await world();
	const home = memoryHome(env);
	const refuses = async (args: string[], why: RegExp, cwd = shop) => {
		const before = stateOf(home);
		await assert.rejects(task(['start', ...args], '', {}, cwd), why);
		assert.equal(stateOf(home), before);
	};
	await add({ title: 'One' });
	await start(['--note', 'aa01']);
	await refuses(['--note', 'aa01'], /aa01: its Task one is open already; go on with it \(kalfa planner task switch one\)/);
	await apply([{ add: { id: 'aa02', key: KEY, title: 'Two', state: 'done', result: 'So' } }, { add: { id: 'aa03', key: OTHER, title: 'Three' } }, { add: { id: 'aa04', key: KEY, title: 'Four' } }]);
	await refuses(['--note', 'aa02'], /aa02: it is done; to take it up again, open it first/);
	await refuses(['--note', 'aa03'], /aa03: it is of github\.com\/o\/other, and its Task starts there/);
	await refuses(['--note', 'gone'], /no Note gone here/);
	await refuses(['--note', 'aa04', '--task', 'one'], /Task 'one' already exists \(open\)/);
	await refuses(['--note', 'aa04', '--plan', 'none.md'], /--plan: no file/);
	await assert.rejects(task(['start', '--note', 'aa04'], '', AGENT), /give --done-when/);
});

test('one that the user put off is taken up, and stays theirs', async () => {
	const { start, get, add } = await world();
	await add({ title: 'Later', state: 'deferred', condition: 'the redesign is live' });
	assert.deepEqual((await get('aa01')).yours, ['title', 'place']);
	await start(['--note', 'aa01']);
	const note = await get('aa01');
	assert.deepEqual([note.state, note.condition, note.yours, note.task], ['inbox', undefined, ['title', 'place'], { id: 'later' }]);
});

test('a Note for every project names the project of its Task too', async () => {
	const { start, task, get, apply } = await world();
	await apply([{ add: { id: 'aa05', layer: 'personal', title: 'Anywhere' } }]);
	await start(['--note', 'aa05']);
	assert.deepEqual((await get('aa05')).task, { id: 'anywhere', key: KEY });
	await task(['close', '--task', 'anywhere'], '**Done:** so.\n');
	assert.equal((await get('aa05')).state, 'done');
});

test('an agent takes up what it put off itself, and not what the user put off', async () => {
	const { task, get, add, json, shop } = await world();
	await add({ title: 'Later', state: 'deferred', condition: 'the redesign is live' });
	await assert.rejects(task(['start', '--note', 'aa01', '--done-when', 'it is later'], '', AGENT), /aa01: the user put it off, so they alone bring it back: tell them its id/);
	const kept = await get('aa01');
	assert.deepEqual([kept.state, kept.condition, kept.task], ['deferred', 'the redesign is live', undefined]);
	await json(shop, ['add', '--id', 'aa02', '--title', 'Mine', '--state', 'deferred']);
	await task(['start', '--note', 'aa02', '--done-when', 'it is mine'], '', AGENT);
	assert.equal((await get('aa02')).state, 'inbox');
});

test('the user ends the Note with its Task, it opens again with it, and is free once nobody meant the Task', async () => {
	const { start, task, get, add, json, shop } = await world();
	await add({ title: 'One' });
	await start(['--note', 'aa01', '--done-when', 'it is one']);
	assert.ok((await task(['close', '--task', 'one'], HOLDS)).includes('Note aa01 is done with it'));
	const closed = await get('aa01');
	assert.deepEqual([closed.state, closed.closed?.result, closed.task], ['done', 'Task one closed', { id: 'one' }]);
	assert.ok((await task(['reopen', '--task', 'one'])).includes('Note aa01 is open again with it'));
	assert.deepEqual([(await get('aa01')).state, (await get('aa01')).task], ['inbox', { id: 'one' }]);
	assert.ok((await task(['remove', 'one'])).includes('Note aa01 has no Task any more'));
	assert.equal((await json(shop, ['show', 'aa01'])).note.task, undefined);
	assert.equal((await start(['--note', 'aa01'])).id, 'one');
});

test('the close of an agent leaves the Note to the word of the user, and says how it is done then', async () => {
	const { task, get, add, json, shop } = await world();
	await add({ title: 'One' });
	await task(['start', '--note', 'aa01', '--done-when', 'it is one'], '', AGENT);
	const said = await task(['close', '--task', 'one'], HOLDS, AGENT);
	assert.equal(said.at(-1), 'Note aa01 stays open until the user says that it is done; on their word: kalfa planner note change aa01 --state done --result "Task one closed"');
	assert.equal((await get('aa01')).state, 'inbox');
	await json(shop, ['change', 'aa01', '--state', 'done', '--result', 'Task one closed']);
	assert.ok((await task(['reopen', '--task', 'one'], '', AGENT)).includes('Note aa01 is open again with it'));
});

test('the Note stays open where the finish line was not met, and where the result still waits for the user', async () => {
	const { start, task, get, add } = await world();
	await add({ title: 'One' });
	await start(['--note', 'aa01', '--done-when', 'it is one']);
	await task(['close', '--task', 'one'], NOT_MET);
	assert.equal((await get('aa01')).state, 'inbox');
	const again = await start(['--note', 'aa01', '--done-when', 'it is one', '--task', 'again']);
	assert.deepEqual((await get('aa01')).task, { id: again.id });
	const said = await task(['close', '--task', 'again'], HOLDS, { [ROLE_ENV]: 'worker' });
	assert.equal((await get('aa01')).state, 'inbox');
	assert.ok(!said.some((line) => line.startsWith('Note ')));
});

test('an agent starts no second Task over a result that waits for the user, and one where the finish line was not met', async () => {
	const { task, get, add } = await world();
	await add({ title: 'One' });
	const again = ['start', '--note', 'aa01', '--done-when', 'it is one'];
	await task(again, '', { ...AGENT, [ROLE_ENV]: 'worker' });
	await task(['close', '--task', 'one'], HOLDS, { ...AGENT, [ROLE_ENV]: 'worker' });
	await assert.rejects(task(again, '', AGENT), /aa01: its Task one has ended, and the result waits for the user: .*\(kalfa planner task reopen --task one\)/);
	assert.deepEqual((await get('aa01')).task, { id: 'one' });
	await task(['reopen', '--task', 'one'], '', AGENT);
	await task(['close', '--task', 'one'], NOT_MET, AGENT);
	await task(again, '', AGENT);
	assert.deepEqual((await get('aa01')).task, { id: 'one-2' });
});

test('the session start counts a Note until an open Task has it, and again once that has ended', async () => {
	const { task, add, told } = await world();
	await add({ title: 'One' });
	assert.equal(await told(), 'Notes, work that no open Task has: 1 open (project: 1 inbox).');
	await task(['start', '--note', 'aa01', '--done-when', 'it is one'], '', AGENT);
	assert.equal(await told(), undefined);
	await task(['close', '--task', 'one'], NOT_MET, AGENT);
	assert.equal(await told(), 'Notes, work that no open Task has: 1 open (project: 1 inbox; 1 whose Task is not open).');
});

test('a Task closes whole where its Note cannot be written: in a home from before the Notes, and behind a lock of git', async () => {
	let closes = 0;
	atClose = () => void closes++;
	const old = await world();
	homeWith(memoryHome(old.env), { [inProject(KEY, 'notes/3f9a01bc.json')]: rawCard('3f9a01bc', { task: { id: 'one' } }) });
	await old.task(['start', 'One', '--task', 'one', '--done-when', 'it is one']);
	assert.ok(!(await old.run(['close', '--task', 'one'], HOLDS)).stderr.some((line) => line.includes('Note')));
	assert.deepEqual([closes, readRecord(old.shop, 'one', old.env)?.header.status], [1, 'closed']);

	const { start, run, get, add, env } = await world();
	await add({ title: 'One' });
	await start(['--note', 'aa01', '--done-when', 'it is one']);
	const lock = join(memoryHome(env), '.git', 'index.lock');
	// A lock with no living git behind it would go. This one lives until its input ends.
	let other: ChildProcess | undefined;
	atClose = () => {
		other = spawn('git', ['cat-file', '--batch-check'], { cwd: memoryHome(env), stdio: ['pipe', 'ignore', 'ignore'] });
		writeFileSync(lock, '');
	};
	const { stderr } = await run(['close', '--task', 'one'], HOLDS).finally(() => {
		atClose = undefined;
		other?.kill();
	});
	assert.ok(existsSync(lock));
	assert.match(stderr.join('\n'), /^kalfa: Note aa01 stays as it is: /m);
	assert.equal((await get('aa01')).state, 'inbox');
});

test('a start that is refused outside git leaves nothing in the folder, and one that is not makes it a project', async () => {
	const { task } = await world();
	const folder = tempDir();
	await assert.rejects(task(['start', 'A goal'], '', AGENT, folder), /give --done-when/);
	await assert.rejects(task(['start', '--note', 'gone', '--done-when', 'x'], '', AGENT, folder), /no Note gone here/);
	assert.deepEqual(readdirSync(folder), []);
	await task(['start', 'A goal', '--done-when', 'x'], '', AGENT, folder);
	assert.deepEqual(readdirSync(folder), ['.kalfa']);
	assert.equal(loadProject(folder)?.root, folder);
});
