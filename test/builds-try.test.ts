// `kalfa setup update try` (ADR 0009): a build of a branch before its merge.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildsWorld } from './builds-fixtures.ts';

test('a try runs a branch, stays while develop moves on, and ends when the branch is in it', async () => {
	const world = buildsWorld();
	const first = (await world.update()).live!.commit!;
	const tried = world.commit('none', 'feat/one');
	const during = await world.update('try', 'feat/one');
	assert.deepEqual([during.state, during.live?.kind, during.live?.branch, during.live?.commit], ['trying', 'try', 'feat/one', tried]);
	world.git('switch', '-q', 'develop');
	world.commit({ other: 'x\n' });
	assert.equal((await world.update()).live?.commit, tried);
	world.git('merge', '-q', '--no-edit', 'feat/one');
	const merged = await world.update();
	assert.deepEqual([merged.state, merged.live?.kind, merged.live?.commit], ['newest', 'dev', world.git('rev-parse', 'HEAD')]);
	assert.equal(merged.before?.commit, tried);
	assert.equal((await world.update('try', 'feat/one')).refused?.reason, 'in-develop');
	assert.notEqual(first, tried);
});

test('going back from a try, or from a second one, ends at the build before the first', async () => {
	const world = buildsWorld();
	const first = (await world.update()).live!.commit;
	world.commit('none', 'feat/one');
	await world.update('try', 'feat/one');
	const second = world.commit('none', 'feat/two');
	assert.equal((await world.update('try', 'feat/two')).live?.commit, second);
	const back = await world.update('back');
	assert.deepEqual([back.live?.commit, back.state, back.fell?.branch], [first, 'newest', 'feat/two']);
});

test('a branch that is not there, or is no name of one, is refused, for a program with exit code 0', async () => {
	const world = buildsWorld();
	for (const branch of ['feat/none', '../x', 'a b', 'x*', 'x:y']) assert.equal((await world.update('try', branch)).refused?.reason, 'no-branch', branch);
	const { code, err } = await world.say('try', 'feat/none');
	assert.equal(code, 1);
	assert.match(err, /there is no branch feat\/none on GitHub/);
	assert.equal(world.live(), undefined);
});
