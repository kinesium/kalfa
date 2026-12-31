// `kalfa setup update` (ADR 0009): when it brings a build and when it does not, and
// what it says of a machine that cannot take one.
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { versionsFolder } from '../src/core/builds/folder.ts';
import { isRunning, readBuilds } from '../src/core/builds/state.ts';
import { buildsWorld, type World } from './builds-fixtures.ts';
import { pathOf } from './helpers.ts';

const versions = ({ env }: World): string[] => readdirSync(versionsFolder(env)).filter((name) => name !== 'current').sort();
const dev = (commit: string): string => `dev-${commit.slice(0, 12)}`;

test('the newest develop goes live after its trial, with the release before it beside it', async () => {
	const world = buildsWorld();
	const commit = world.git('rev-parse', 'HEAD');
	const before = await world.update('state');
	assert.equal(before.state, 'waiting');
	assert.equal(before.live?.kind, 'release');

	const after = await world.update();
	assert.equal(after.state, 'newest');
	assert.deepEqual([after.live?.kind, after.live?.commit, after.live?.version], ['dev', commit, '1.0.0']);
	assert.equal(after.before?.kind, 'release');
	assert.deepEqual(after.live?.installed, [{ name: 'claude', changes: ['skills: link none-1'] }]);
	assert.ok(existsSync(after.live!.program) && existsSync(after.before!.program));
	assert.deepEqual(versions(world), ['1.0.0', dev(commit)]);
	assert.ok(after.live!.since > before.live!.since);
	assert.deepEqual(await world.update('state'), after);

	const calls = world.calls().length;
	assert.equal((await world.update()).state, 'newest');
	assert.equal(world.calls().length, calls, 'a look with nothing new runs no build');
});

test('a change of pages alone makes no build, and the newer of two merges is the one that is built', async () => {
	const world = buildsWorld();
	const first = (await world.update()).live!.commit;
	world.commit({ 'docs/plan.md': 'a page\n', 'CONTEXT.md': 'words\n' });
	const pages = await world.update();
	assert.deepEqual([pages.state, pages.live?.commit], ['newest', first]);
	const skipped = world.commit('none');
	const newest = world.commit('none');
	assert.equal((await world.update()).live?.commit, newest);
	assert.ok(!world.calls().some((call) => call.startsWith(`none-${skipped}`)));
	assert.deepEqual(versions(world), [dev(first!), dev(newest)].sort());
});

test('a machine that follows the releases makes no builds', async () => {
	const world = buildsWorld({ follows: 'release' });
	const after = await world.update();
	assert.deepEqual([after.follows, after.state, after.live?.kind, after.looked], ['release', undefined, 'release', undefined]);
	assert.equal((await world.update('try', 'develop')).refused?.reason, 'follows-release');
	assert.equal((await world.update('follow', 'dev')).follows, 'dev');
	assert.equal((await world.update()).live?.kind, 'dev');
	assert.equal((await world.update('follow', 'release')).follows, 'release');
});

test('without GitHub the live build stays, and the next look goes on', async () => {
	const world = buildsWorld();
	const { KALFA_REPOSITORY: origin } = world.env;
	world.env.KALFA_REPOSITORY = join(world.home, 'nowhere');
	const cut = await world.update();
	assert.equal(cut.state, 'offline');
	assert.match(cut.reason!, /^GitHub: /);
	assert.equal(cut.live?.kind, 'release');
	world.env.KALFA_REPOSITORY = origin;
	assert.equal((await world.update()).state, 'newest');
});

test('a kalfa outside the folder of versions is blocked, since the same moment while that lasts', async () => {
	const world = buildsWorld({ installed: false });
	const first = await world.update();
	assert.deepEqual([first.state, first.block?.kind, first.live], ['blocked', 'not-installed', undefined]);
	assert.match(first.block!['way-out']!, /install a release first/);
	assert.equal((await world.update()).block?.since, first.block?.since);
});

test('without jq the machine is blocked and the commit has not fallen, so with jq the same one goes live', async () => {
	const world = buildsWorld();
	const commit = world.commit('none');
	const { PATH } = world.env;
	world.env.PATH = pathOf('git', 'npm', 'tar', 'gzip', 'sh', 'bash');
	const without = await world.update();
	assert.deepEqual([without.state, without.block?.kind, without.fell, without.live?.kind], ['blocked', 'program', undefined, 'release']);
	assert.equal(without.block?.reason, 'a dev build needs jq, which is not on PATH');
	assert.match((await world.say()).err, /needs jq/);
	assert.deepEqual(readBuilds(world.env).fallen, []);
	world.env.PATH = PATH;
	const after = await world.update();
	assert.deepEqual([after.state, after.live?.commit, after.block], ['newest', commit, undefined]);
});

test('a source copy that a killed run left broken is made again', async () => {
	const world = buildsWorld();
	await world.update();
	writeFileSync(join(world.home, '.cache/kalfa/builds/source.git/HEAD'), '');
	const next = world.commit('none');
	assert.equal((await world.update()).live?.commit, next);
});

test('what a newer kalfa adds to the state is no fault for this one', async () => {
	const world = buildsWorld();
	await world.update();
	const path = join(world.home, '.local/share/kalfa/builds.json');
	writeFileSync(path, JSON.stringify({ ...JSON.parse(readFileSync(path, 'utf8')), later: { any: 'thing' } }));
	assert.equal((await world.update('state')).state, 'newest');
	assert.equal(isRunning(world.env), false);
	assert.deepEqual(readBuilds(world.env).fallen, []);
});
