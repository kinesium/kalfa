// What a close says beside its result (ADR 0006): the next steps, as the ids of
// Notes that can each start as they are, and what nobody checked. Both are
// absent where the close does not give them, and a kalfa from before them still
// reads the record.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { taskCommand } from '../modules/planner/commands/task.ts';
import type { TaskDetailJson, TaskJson } from '../modules/planner/json.ts';
import { UsageError } from '../src/cli/command.ts';
import { projectKey } from '../src/core/memory/home.ts';
import { closeParts } from '../src/core/task-record.ts';
import { readRecord } from '../src/core/task-store.ts';
import { AUTONOMOUS } from '../src/core/work-mode.ts';
import { coreModule } from '../src/modules/core.ts';
import { fakeAdapter, ownModule, registry } from './fakes.ts';
import { captureIo, gitRepo, tempDir } from './helpers.ts';
import { document, markedNote, runNote } from './note-fixtures.ts';
import { git } from './space-fixtures.ts';
import { putRecord } from './task-fixtures.ts';

const task = taskCommand(new Map([['fake', fakeAdapter]]), registry(coreModule, ownModule('planner')));
const ID = 'feat-dark';
const WHOLE = { title: 'Next', goal: 'Make it light', doneWhen: 'It is light', kind: 'small' };
const HOLDS = '**Done:** It is dark.\n**Decisions:** none\n**Done when:** holds — the test ran\n';
const OTHER = 'github.com/o/other';

/** A repository with the open Task feat-dark on its branch, and a way to write Notes. */
async function open(header: object = {}) {
	const env = { HOME: tempDir() };
	const root = gitRepo({ 'kalfa.yaml': 'schema: 1\nmodules: []\n', '.gitignore': '.kalfa/\n' });
	git(root, 'checkout', '-q', '-b', 'feat/dark');
	git(root, 'add', 'kalfa.yaml', '.gitignore');
	git(root, 'commit', '-q', '-m', 'the work');
	await task.run(['start', '--done-when', 'it is dark', 'Make it dark'], captureIo(root, env));
	const record = readRecord(root, ID, env)!;
	putRecord(root, { ...record, header: { ...record.header, ...header } }, env);
	const add = async (id: string, fields: object = WHOLE, key = projectKey(root)) => {
		const { code, err } = await runNote(root, env, ['apply', '--operator'], document([{ add: { id, key, ...fields } }]));
		assert.equal(code, 0, err);
	};
	const close = async (text: string, ...args: string[]) => {
		const io = captureIo(root, env, text);
		assert.equal(await task.run(['close', ...args], io), 0);
		return { out: io.stdout.join('\n'), err: io.stderr.join('\n') };
	};
	const show = async (): Promise<TaskDetailJson> => {
		const io = captureIo(root, env);
		await task.run(['show', '--json', '--task', ID], io);
		return JSON.parse(io.stdout.join('\n')).task;
	};
	const list = async (): Promise<TaskJson[]> => {
		const io = captureIo(root, env);
		await task.run(['list', '--json', '--all'], io);
		return JSON.parse(io.stdout.join('\n')).tasks;
	};
	return { env, root, add, close, show, list, read: () => readRecord(root, ID, env)! };
}

test('a close names two next cards, one of another project, and what nobody checked', async () => {
	const { add, close, show, list } = await open();
	await add('aa01');
	await add('bb02', WHOLE, OTHER);
	const { out, err } = await close(`${HOLDS}**Not checked:** The window on Windows.\n`, '--next-card', 'aa01', '--next-card', 'bb02', '--next-card', 'aa01');
	assert.match(out, /Its next steps are the Notes aa01, bb02/);
	assert.doesNotMatch(err, /Not checked/);
	const shown = await show();
	assert.deepEqual(shown.nextCards, ['aa01', 'bb02'], 'each once, in the order they were given');
	assert.deepEqual(shown.close?.map(({ name }) => name), ['Done', 'Decisions', 'Done when', 'Not checked'], 'the cards are no text of the close');
	assert.equal(shown.close?.at(-1)?.text, 'The window on Windows.');
	assert.deepEqual((await list()).find(({ id }) => id === ID)?.nextCards, ['aa01', 'bb02']);
});

test('a close with neither has no key for them, and one line says that the second is missing', async () => {
	const { close, show, list } = await open();
	const { out, err } = await close(HOLDS);
	assert.doesNotMatch(out, /next steps/);
	assert.equal(err.split('\n').filter((line) => line.includes('Not checked')).length, 1);
	const shown = await show();
	assert.equal('nextCards' in shown, false);
	assert.equal('nextCards' in (await list())[0]!, false);
	assert.ok(!shown.close?.some(({ name }) => name === 'Not checked'));
});

test('the word none says that nothing is left', async () => {
	const { close, show } = await open();
	assert.doesNotMatch((await close(`${HOLDS}**Not checked:** none\n`)).err, /Not checked/);
	assert.equal((await show()).close?.at(-1)?.text, 'none');
});

test('the debrief of an autonomous Task has it too', async () => {
	const { env, root, close, show } = await open({ mode: AUTONOMOUS });
	await markedNote(root, env, ID);
	await close(`${HOLDS}**See:** Open it.\n**Undo:** Revert it.\n**Not checked:** The window on Windows.\n`);
	assert.equal((await show()).brief?.notChecked, 'The window on Windows.');
});

test('a card that cannot start as it is keeps the Task open, and the refusal names each one with what it lacks', async () => {
	const { add, close, show } = await open();
	await add('aa01');
	await add('bb02', { title: 'Raw' });
	await add('cc03', { ...WHOLE, state: 'dropped', result: 'No' });
	await add('dd04', { ...WHOLE, task: { id: 'feat-other' } });
	const cases: [string[], RegExp][] = [
		[['bb02'], /--next-card bb02: it has no goal, no Done when, no kind of work \(kalfa planner note change bb02\)/],
		[['cc03'], /--next-card cc03: it is dropped/],
		[['dd04'], /--next-card dd04: it has a Task already: feat-other/],
		[['zz99'], /--next-card zz99: no Note has this id here/],
		[['aa01', 'bb02', 'zz99'], /bb02: .*\n--next-card zz99: .*\nThe Task stays open/],
	];
	for (const [ids, says] of cases) {
		await assert.rejects(close(HOLDS, ...ids.flatMap((id) => ['--next-card', id])), says, ids.join(' '));
		assert.equal((await show()).status, 'open', ids.join(' '));
	}
	assert.throws(() => closeParts(`${HOLDS}**planner.next-cards:** aa01\n`, ['planner'], {}), /given with --next-card <note id>, not as a part/);
});

test('a Task that a session started has a finish line before it closes; the owner writes it with task update, and the kind too', async () => {
	const { env, root, close, read } = await open({ starter: { host: 'booster', id: 'main' }, 'done-when': undefined });
	await assert.rejects(close('**Done:** It is dark.\n'), /came from a Note with no Done when.*kalfa planner task update --task feat-dark --done-when/);
	assert.equal(read().header.status, 'open');
	await task.run(['update', '--goal', 'Make all dark', '--done-when', 'All is dark', '--kind', 'screen'], captureIo(root, env));
	const { header } = read();
	assert.deepEqual([header.goal, header['done-when'], header.kind], ['Make all dark', 'All is dark', 'screen']);
	await assert.rejects(task.run(['update', '--kind', 'huge'], captureIo(root, env)), UsageError);
	await close(HOLDS);
	assert.equal(read().header.status, 'closed');
});

test('the file holds both as parts of the planner Module, which a kalfa from before them reads', async () => {
	const { add, close, read } = await open();
	await add('aa01');
	await close(`${HOLDS}**Not checked:** The window on Windows.\n`, '--next-card', 'aa01');
	const text = readFileSync(read().path!, 'utf8');
	assert.match(text, /^\*\*planner\.not-checked:\*\* The window on Windows\.$/m);
	assert.match(text, /^\*\*planner\.next-cards:\*\* aa01$/m);
	assert.doesNotMatch(text, /\*\*Not checked:\*\*/);
	assert.doesNotMatch(text.split('---')[1]!, /next|checked/, 'the header has no new key');
});
