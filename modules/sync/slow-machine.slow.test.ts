// A run of the sync on a machine that is slow (ADR 0004): it keeps its limit and
// says why it did not come to its end, no step of it is left half done, and the
// next run does the work.
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { bothWrote, gitInFront, run } from './cut-off-fixtures.ts';
import { git, recordText } from './sync-fixtures.ts';

/** For a limit of 4 s: the start and the end of a program take time too, and booster ends a run 5 s after its limit. */
const ENDS_WITHIN_MS = 8_000;

test('a run whose every git is slow ends within its limit, says why, and the next one does the work', async () => {
	const { two } = await bothWrote();
	const before = two.state();
	const { code, ms, document } = await run(two, ['--code', '--limit', '4'], gitInFront('sleep 0.7').env);
	assert.ok(ms < ENDS_WITHIN_MS, `it took ${ms} ms`);
	assert.deepEqual([code, document.state, document.block], [0, 'waiting', undefined]);
	assert.match(document.reason!, /git .*did not (end|begin).* the time that this run had/);
	assert.deepEqual(two.state(), before);
	const next = (await run(two)).document;
	assert.deepEqual([next.state, next.changed, next.waiting], ['in-step', [two.path('one')], 0]);
});

test('a git that never ends does not hold a run over its limit, at any step, and leaves nothing half done', async () => {
	const endsAt = async (step: string) => {
		const { one, two } = await bothWrote();
		writeFileSync(join(two.home, two.path('by-hand')), recordText('Not committed yet'));
		const { code, ms, document } = await run(two, ['--limit', '4'], gitInFront(`case "$*" in *"${step}"*) exec sleep 60 ;; esac`).env);
		assert.ok(ms < ENDS_WITHIN_MS, `${step}: it took ${ms} ms`);
		assert.deepEqual([code, document.block], [0, undefined], step);
		assert.equal(two.read(two.path('by-hand')), recordText('Not committed yet'), step);
		assert.deepEqual((await run(two)).document.state, 'in-step', step);
		await one.synced();
		assert.deepEqual(one.state(), two.state(), step);
		assert.equal(one.read(one.path('by-hand')), recordText('Not committed yet'), step);
	};
	await Promise.all(['status', 'commit', 'worktree add', 'merge --quiet', 'rev-list'].map(endsAt));
});

test('the time ends no git between the files that a sync moved and the commit that they are of', async () => {
	const { two } = await bothWrote();
	const { document } = await run(two, ['--limit', '8'], gitInFront('case "$*" in *"reset --quiet --mixed"*) sleep 9 ;; esac').env);
	assert.deepEqual([document.block, document.changed], [undefined, [two.path('one')]]);
	assert.equal(git(two.home, 'status', '--porcelain'), '');
	assert.equal(git(two.home, 'log', '-1', '--format=%s'), 'merge on two');
});
