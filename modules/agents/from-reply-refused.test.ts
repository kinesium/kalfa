// Where the card of a Task that has ended does not go on (ADR 0005, 0006): no old
// yes starts anything, and no work begins away from the work that it answers.
import assert from 'node:assert/strict';
import { existsSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { commitHome, projectLayerOfKey } from '../../src/core/memory/home.ts';
import { afterOf, workAt } from '../../src/core/task-after.ts';
import { archiveChange, readRecord } from '../../src/core/task-store.ts';
import { AS_STOPPED, card, commitOf, DESIGNED, DONE, FIRST, KEY, NEXT, STOPPED } from '../../test/card-fixtures.ts';
import { cli, HERE, promptsOf } from '../../test/request-fixtures.ts';
import { git } from '../../test/space-fixtures.ts';
import { putRecord } from '../../test/task-fixtures.ts';

test('with no reply nothing starts: not for a Task in work, nor for one that is done, stopped or in the archive', async () => {
	for (const [text, ...end] of [[DONE], [STOPPED, ...AS_STOPPED], [DESIGNED, '--end', 'design']] as [string, ...string[]][]) {
		const { home, refused, start, calls, close, work } = await card();
		assert.equal((await start(FIRST)).error, undefined);
		calls.length = 0;
		assert.equal(await refused(NEXT), 'aa01: it has a Task already: feat-one');
		work('feat-one', text === DONE);
		assert.equal((await close('feat-one', text, ...end)).error, undefined);
		calls.length = 0;
		const says = "aa01: it has a Task already: feat-one, which has ended; it goes on only after the user's reply";
		for (const args of [NEXT, FIRST, ['--name', 'two']]) assert.equal(await refused(args), says, args.join(' '));
		commitHome(home, archiveChange(projectLayerOfKey(home, KEY), ['feat-one']), 'archive');
		assert.equal(await refused(NEXT), says);
	}
});

test('hole 1 and 2: a repeated mark, a new one and an edit of the text start nothing for a card that has ended', async () => {
	const { refused, run, set } = await card();
	await run(FIRST, DONE);
	const says = /^aa01: it has a Task already: feat-one, which has ended/;
	await set({ mode: 'autonomous' });
	assert.match(await refused(NEXT), says);
	await set({ goal: 'Make it darker' });
	assert.match(await refused(NEXT), says);
	await set({ mode: null });
	await set({ mode: 'autonomous' });
	assert.match(await refused(NEXT), says);
});

test('hole 3: one reply starts one Task, also when an agent ties the Note to an old one again', async () => {
	const { goOn, run, set, start } = await card();
	await run(FIRST, DONE);
	await goOn();
	assert.equal((await start(NEXT)).error, undefined);
	const three = ['--branch', 'feat/three'];
	await set({ task: { id: 'feat-one' } });
	assert.match((await start(three)).error ?? '', /^aa01: it is not marked as autonomous/);
	await set({ mode: 'autonomous' });
	assert.match((await start(three)).error ?? '', /^aa01: it has a Task already: feat-two, which the user's reply to Task feat-one has started$/, 'even with a new mark');
});

test('hole 4: a card goes on after its Task was archived, and no new Task takes a name that an old one had', async () => {
	const { goOn, home, record, refused, run, start } = await card();
	const commit = await run(FIRST, STOPPED, ...AS_STOPPED);
	commitHome(home, archiveChange(projectLayerOfKey(home, KEY), ['feat-one']), 'archive');
	await goOn();
	assert.equal(await refused(FIRST), "aa01: Task 'feat-one' exists and is of other work; give another --branch or --name");
	assert.equal((await start(NEXT)).error, undefined);
	assert.deepEqual([afterOf(record('feat-two'))!.task, workAt(record('feat-one'))!.commit], ['feat-one', commit]);
});

test('hole 5: the close of an autonomous Task on a branch waits for all of its work to be committed', async () => {
	const { at, close, record, start, work, root, base } = await card();
	assert.equal((await start(FIRST)).error, undefined);
	const commit = work('feat-one');
	writeFileSync(join(at('feat-one'), 'new.txt'), 'not committed');
	const { error } = await close('feat-one', STOPPED, ...AS_STOPPED);
	assert.equal(error, `${at('feat-one')} has 1 file with changes that are not committed, and what goes on from this Task starts from its commits: commit them on feat/one or take them away, then close again`);
	assert.equal(readRecord(root, 'feat-one', base)!.header.status, 'open');
	git(at('feat-one'), 'add', 'new.txt');
	git(at('feat-one'), 'commit', '-q', '-m', 'the rest');
	assert.equal((await close('feat-one', STOPPED, ...AS_STOPPED)).error, undefined);
	assert.notEqual(workAt(record('feat-one'))!.commit, commit);
});

test('a Task with several branches: the close looks at each checkout, and the next Task goes on from the first branch', async () => {
	const { at, close, goOn, host, record, repo, root, start, work, base } = await card();
	assert.equal((await start(FIRST)).error, undefined);
	const commit = work('feat-one');
	const more = join(repo.dir, 'more');
	git(root, 'worktree', 'add', '-q', '-b', 'feat/more', more, 'origin/HEAD');
	assert.equal((await cli(host, root, base, ['task', 'update', '--task', 'feat-one', '--add-branch', 'feat/more'])).error, undefined);
	writeFileSync(join(more, 'new.txt'), 'not committed');
	assert.match((await close('feat-one', STOPPED, ...AS_STOPPED)).error ?? '', /more has 1 file with changes that are not committed, .*: commit them on feat\/more or take them away, then close again$/);
	git(more, 'add', 'new.txt');
	git(more, 'commit', '-q', '-m', 'more');
	assert.equal((await close('feat-one', STOPPED, ...AS_STOPPED)).error, undefined);
	assert.equal(workAt(record('feat-one'))!.commit, commit);
	await goOn();
	assert.equal((await start(NEXT)).error, undefined);
	assert.deepEqual([afterOf(record('feat-two'))!.branch, commitOf(at('feat-two'))], ['feat/one', commit]);
});

test('the work of a stopped Task that is not here: from origin where that has it, else the machine that has it is named', async () => {
	const { at, goOn, record, refused, repo, root, run, start, base } = await card();
	await run(FIRST, STOPPED, ...AS_STOPPED);
	const one = record('feat-one');
	const lies = (commit: string, machine: string) => putRecord(root, { ...one, close: new Map([...one.close!, ['agents.at', `${commit} on ${machine}`]]) }, base);
	await goOn();
	lies('b'.repeat(40), 'desk');
	assert.equal(await refused(NEXT), 'aa01: the work of its Task feat-one lies on branch feat/one on desk, and it is not here: push that branch there, or have the user reply on desk');
	assert.equal(existsSync(at('feat-two')), false);
	lies('b'.repeat(40), HERE);
	assert.match(await refused(NEXT), /its commit b{12} is on this machine no more, nor on origin: it can only be undone, or go on in guided work$/);

	const desk = join(repo.dir, 'desk');
	git(repo.dir, 'clone', '-q', repo.origin, desk);
	git(desk, 'commit', '-q', '--allow-empty', '-m', 'on desk');
	git(desk, 'push', '-q', 'origin', 'HEAD:refs/heads/feat/one');
	lies(commitOf(desk), 'desk');
	assert.equal((await start(NEXT)).error, undefined);
	assert.equal(commitOf(at('feat-two')), commitOf(desk));
});

test('a branch that exists with other work is no place to go on, and a Task with no branch is told where the work is', async () => {
	const { calls, get, goOn, repo, run, start } = await card();
	await run(FIRST, STOPPED, ...AS_STOPPED);
	await goOn();
	git(repo.main, 'branch', 'feat/other', 'origin/HEAD');
	assert.match((await start(['--branch', 'feat/other'])).error ?? '', /^the branch feat\/other exists and does not have the work of Task feat-one, from which this one goes on; give another --branch$/);
	assert.deepEqual([calls, (await get()).task], [[], { id: 'feat-one' }]);
	assert.equal((await start(['--name', 'look'])).error, undefined);
	assert.match(promptsOf(calls)[0]!, /Its work is on the branch feat\/one\./);
});
