// The close of an autonomous Task (ADR 0005): its three ends, what each needs,
// and the debrief that the user reads. A guided Task closes as it did.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { test } from 'node:test';
import { taskCommand } from '../modules/planner/commands/task.ts';
import type { TaskDetailJson } from '../modules/planner/json.ts';
import { main } from '../src/cli/main.ts';
import { UsageError } from '../src/cli/command.ts';
import { AUTONOMOUS, STOP_REASONS } from '../src/core/work-mode.ts';
import { readRecord } from '../src/core/task-store.ts';
import { coreModule } from '../src/modules/core.ts';
import { fakeAdapter, ownModule, registry } from './fakes.ts';
import { captureIo, gitRepo, tempDir } from './helpers.ts';
import { markedNote } from './note-fixtures.ts';
import { git } from './space-fixtures.ts';
import { putRecord } from './task-fixtures.ts';

const task = taskCommand(new Map([['fake', fakeAdapter]]), registry(coreModule, ownModule('planner')));
const ID = 'feat-dark';

/** A repository with the open Task feat-dark, autonomous or guided, on its branch. */
async function open(mode?: typeof AUTONOMOUS) {
	const env = { HOME: tempDir() };
	const root = gitRepo({ 'kalfa.yaml': 'schema: 1\nmodules: []\n', '.gitignore': '.kalfa/\n', 'docs/design.md': '# A design\n' });
	execFileSync('git', ['-C', root, 'checkout', '-q', '-b', 'feat/dark']);
	git(root, 'add', 'kalfa.yaml', '.gitignore', 'docs/design.md');
	git(root, 'commit', '-q', '-m', 'the work');
	await task.run(['start', '--done-when', 'it is dark', 'Make it dark'], captureIo(root, env));
	const record = readRecord(root, ID, env)!;
	if (mode) {
		putRecord(root, { ...record, header: { ...record.header, mode } }, env);
		await markedNote(root, env, ID);
	}
	const close = (text: string, ...args: string[]) => task.run(['close', ...args], captureIo(root, env, text));
	const show = async (): Promise<TaskDetailJson> => {
		const io = captureIo(root, env);
		await task.run(['show', '--json', '--task', ID], io);
		return JSON.parse(io.stdout.join('\n')).task;
	};
	const status = () => readRecord(root, ID, env)!.header.status;
	return { env, root, close, show, status };
}

const parts = (more: Record<string, string> = {}): string =>
	Object.entries({ Done: 'The window is dark.', Decisions: '- It follows the system. Alternative: a switch.', ...more })
		.filter(([, text]) => text)
		.map(([name, text]) => `**${name}:** ${text}\n`)
		.join('');
const DONE = { 'Done when': 'holds — the test ran', See: 'Open the window, version 2.', Undo: 'Revert abc1234.' };

test('done: the finish line holds, and the debrief says what changed, the decisions, how to see it, the proof and how to undo it', async () => {
	const { close, show } = await open(AUTONOMOUS);
	assert.deepEqual([(await show()).mode, (await show()).brief, (await show()).end], ['autonomous', undefined, undefined]);
	const decisions = '- It follows the\n  system, as the shell does. Alternative: a switch\n  in the settings.\n- The icons stay. Alternative: a second set.';
	assert.equal(await close(parts({ ...DONE, Decisions: `\n${decisions}` })), 0);
	const { mode, end, brief } = await show();
	assert.deepEqual([mode, end], ['autonomous', undefined]);
	assert.deepEqual(brief, {
		changed: 'The window is dark.',
		decisions: [
			{ text: 'It follows the system, as the shell does.', alternative: 'a switch in the settings.' },
			{ text: 'The icons stay.', alternative: 'a second set.' },
		],
		see: 'Open the window, version 2.',
		proof: 'the test ran',
		undo: 'Revert abc1234.',
	});
});

test('design: nothing is built, and the page is a file of the repository', async () => {
	const { root, close, show, status } = await open(AUTONOMOUS);
	const text = parts({ Decisions: 'none', 'Done when': 'not met — the screen needs a yes' });
	for (const page of ['docs/none.md', '../design.md', join(root, '..', 'x.md'), '.']) await assert.rejects(close(text, '--end', 'design', '--page', page), /--page: no file/, page);
	assert.equal(status(), 'open');
	assert.equal(await close(text, '--end', 'design', '--page', './docs/design.md'), 0);
	const { end, brief } = await show();
	assert.deepEqual(end, { is: 'design', page: 'docs/design.md' });
	assert.deepEqual(brief, { changed: 'The window is dark.', decisions: [], why: 'the screen needs a yes' });
	const other = await open(AUTONOMOUS);
	assert.equal(await other.close(text, '--end', 'design'), 0);
	assert.deepEqual((await other.show()).end, { is: 'design' });
});

test('stopped: one of the seven reasons, with what is needed', async () => {
	assert.deepEqual(STOP_REASONS, ['payment', 'infrastructure', 'install', 'secret', 'data-loss', 'unclear-goal', 'failed']);
	const { env, root, close, show } = await open(AUTONOMOUS);
	const text = parts({ 'Done when': 'not met — it needs a key. Which one?', Undo: 'Delete the branch.' });
	for (const args of [['--end', 'stopped'], ['--end', 'stopped', '--reason', 'tired'], ['--reason', 'secret'], ['--end', 'design', '--reason', 'secret'], ['--end', 'stopped', '--reason', 'secret', '--page', 'docs/design.md'], ['--end', 'done']]) await assert.rejects(close(text, ...args), UsageError, args.join(' '));
	assert.equal(await close(text, '--end', 'stopped', '--reason', 'secret'), 0);
	const { end, brief } = await show();
	assert.deepEqual(end, { is: 'stopped', for: 'secret' });
	assert.deepEqual([brief!.why, brief!.undo, brief!.see, brief!.proof], ['it needs a key. Which one?', 'Delete the branch.', undefined, undefined]);
	const list = captureIo(root, env);
	await task.run(['list', '--json'], list);
	const [listed] = JSON.parse(list.stdout.join('\n')).tasks;
	assert.deepEqual([listed.mode, listed.end, listed.brief], ['autonomous', end, undefined]);
});

test('a close that is none of the three ends, or has no whole debrief, is refused with how to close, and the Task stays open', async () => {
	const { close, status } = await open(AUTONOMOUS);
	const notMet = { 'Done when': 'not met — no key' };
	const design = ['--end', 'design'];
	const cases: [string, string[], RegExp][] = [
		['', [], /finish line/],
		[parts(), [], /finish line/],
		[parts(DONE), design, /holds is done, so it has no --end design/],
		[parts(notMet), [], /says how it ended, with --end/],
		[parts({ ...DONE, See: '' }), [], /needs the part \*\*See:\*\*/],
		[parts({ ...DONE, Undo: '' }), [], /needs the part \*\*Undo:\*\*/],
		[parts({ ...notMet, Decisions: '' }), design, /needs the part \*\*Decisions:\*\*/],
		[parts({ ...notMet, Done: '' }), design, /needs the part \*\*Done:\*\*/],
		[parts({ ...notMet, Decisions: '- It is blue.\n- It is big. Alternative: small.' }), design, /neither: "- It is blue\."/],
		[parts({ ...notMet, Decisions: 'It is blue. Alternative: red.' }), design, /neither: "It is blue/],
	];
	for (const [text, args, why] of cases) {
		await assert.rejects(close(text, ...args), (error: Error) => why.test(error.message) && /the question to the user, in one or two sentences, then the recommendation with its reason, which begins with "I recommend"/.test(error.message) && /ask nobody/.test(error.message) && !/ask the user whether/.test(error.message), why.source);
		assert.equal(status(), 'open', why.source);
	}
});

test('a guided Task refuses an end, See and Undo, and closes as before with no debrief', async () => {
	const { env, root, close, show, status } = await open();
	await assert.rejects(close(parts({ 'Done when': 'not met — later' }), '--end', 'design'), /this Task is guided/);
	for (const part of ['See', 'Undo']) await assert.rejects(close(parts({ 'Done when': 'holds — it ran', [part]: 'So.' })), new RegExp(`${part}`));
	await assert.rejects(close(parts()), /ask the user whether it holds/);
	assert.equal(status(), 'open');
	const before = await show();
	assert.deepEqual(['mode', 'end', 'brief'].filter((key) => key in before), []);
	assert.equal(await close(parts({ Decisions: 'It is blue.', 'Done when': 'holds — it ran' })), 0);
	const after = await show();
	assert.deepEqual(['mode', 'end', 'brief'].filter((key) => key in after), []);
	const io = captureIo(root, env);
	assert.equal(await main(['planner', 'task', 'close', '--end', 'other'], io), 2);
});
