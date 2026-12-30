// The guided Task of a Note (modules/planner/note-task.ts): the two are one piece
// of work from the start to the end, on any harness.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { taskCommand } from '../modules/planner/commands/task.ts';
import type { TaskDetailJson } from '../modules/planner/json.ts';
import { ROLE_ENV } from '../src/core/session-env.ts';
import { memoryHome } from '../src/core/memory/homes.ts';
import { coreModule } from '../src/modules/core.ts';
import { fakeAdapter, ownModule, registry } from './fakes.ts';
import { captureIo } from './helpers.ts';
import { stateOf } from './homes-fixtures.ts';
import { noteMachine } from './note-fixtures.ts';

const KEY = 'github.com/o/shop';
const OTHER = 'github.com/o/other';

const command = taskCommand(new Map([['fake', fakeAdapter]]), registry(coreModule, ownModule('planner')));

async function world() {
	const machine = noteMachine([KEY, OTHER]);
	const { env, shop, json, apply, outside } = machine;
	const task = async (args: string[], stdin = '', more: NodeJS.ProcessEnv = {}, cwd = shop): Promise<string[]> => {
		const io = captureIo(cwd, { ...env, ...more }, stdin);
		assert.equal(await command.run(args, io), 0);
		return io.stdout;
	};
	const start = async (args: string[], cwd = shop): Promise<TaskDetailJson> => JSON.parse((await task(['start', ...args, '--json'], '', {}, cwd)).join('\n')).task;
	const get = async (id: string) => (await json(outside, ['show', id])).note;
	const add = async (note: object) => (await apply([{ add: { id: 'aa01', key: KEY, ...note } }])).notes[0]!;
	return { ...machine, task, start, get, add };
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
	await assert.rejects(task(['start', '--note', 'aa04'], '', { KALFA_FAKE_HARNESS: '1' }), /give --done-when/);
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

test('the Note ends with its Task, opens again with it, and is free once nobody meant the Task', async () => {
	const { start, task, get, add, json, shop } = await world();
	await add({ title: 'One' });
	await start(['--note', 'aa01', '--done-when', 'it is one']);
	assert.ok((await task(['close', '--task', 'one'], '**Done when:** holds — seen.\n')).includes('Note aa01 is done with it'));
	const closed = await get('aa01');
	assert.deepEqual([closed.state, closed.closed?.result, closed.task], ['done', 'Task one closed', { id: 'one' }]);
	assert.ok((await task(['reopen', '--task', 'one'])).includes('Note aa01 is open again with it'));
	assert.deepEqual([(await get('aa01')).state, (await get('aa01')).task], ['inbox', { id: 'one' }]);
	assert.ok((await task(['remove', 'one'])).includes('Note aa01 has no Task any more'));
	assert.equal((await json(shop, ['show', 'aa01'])).note.task, undefined);
	assert.equal((await start(['--note', 'aa01'])).id, 'one');
});

test('the Note stays open where the finish line was not met, and where the result still waits for the user', async () => {
	const { start, task, get, add } = await world();
	await add({ title: 'One' });
	await start(['--note', 'aa01', '--done-when', 'it is one']);
	await task(['close', '--task', 'one'], '**Done when:** not met — it is two.\n');
	assert.equal((await get('aa01')).state, 'inbox');
	const again = await start(['--note', 'aa01', '--done-when', 'it is one', '--task', 'again']);
	assert.deepEqual((await get('aa01')).task, { id: again.id });
	await task(['close', '--task', 'again'], '**Done when:** holds — seen.\n', { [ROLE_ENV]: 'worker' });
	assert.equal((await get('aa01')).state, 'inbox');
});
