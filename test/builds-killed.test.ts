// A run of `kalfa setup update` that is killed (ADR 0009): the next one ends its
// switch and removes its copy of the memory.
import assert from 'node:assert/strict';
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { liveBuild } from '../src/core/builds/folder.ts';
import { readBuilds } from '../src/core/builds/state.ts';
import { buildsWorld, type World } from './builds-fixtures.ts';

/** Without the one of install.sh. */
const installs = (world: World): string[] => world.calls().filter((call) => call.endsWith(' setup install')).slice(1);
const leftTrials = ({ home, env }: World): string[] =>
	[join(home, '.cache/kalfa/builds'), env.TMPDIR!].flatMap((dir) => readdirSync(dir).filter((name) => name.startsWith('kalfa-trial-')).map((name) => join(dir, name)));

test('the run after a kill between the switch and kalfa setup install does that install, once', async () => {
	const world = buildsWorld();
	const commit = world.commit('none');
	world.killed('switch');
	assert.equal(world.live(), commit);
	assert.deepEqual(installs(world), []);

	const after = await world.update();
	assert.deepEqual([after.state, after.live?.commit], ['newest', commit]);
	assert.deepEqual(installs(world), ['none-2 setup install']);
	assert.deepEqual(after.live?.installed, [{ name: 'claude', changes: ['skills: link none-2'] }]);
	await world.update();
	assert.equal(installs(world).length, 1);
});

test('it does the install without GitHub too', async () => {
	const world = buildsWorld();
	world.commit('none');
	world.killed('switch');
	world.env.KALFA_REPOSITORY = join(world.home, 'nowhere');
	assert.equal((await world.update()).state, 'offline');
	assert.equal(installs(world).length, 1);
});

test('an install that fails there is done again by the run after it', async () => {
	const world = buildsWorld();
	world.commit('install');
	world.killed('switch');
	assert.match((await world.say()).err, /the settings are gone/);
	const next = world.commit('none');
	assert.equal((await world.update()).live?.commit, next);
	assert.equal(readBuilds(world.env).switching, undefined);
	assert.deepEqual(installs(world), ['install-2 setup install', 'install-2 setup install', 'none-3 setup install']);
});

test('a way back that is killed in its switch stays taken, with the skills of the version before', async () => {
	const world = buildsWorld();
	const first = (await world.update()).live!.commit;
	const second = world.commit('none');
	await world.update();
	const before = installs(world).length;
	world.killed('switch', 'back');
	assert.equal(world.live(), first);

	const after = await world.update();
	assert.deepEqual([after.state, after.live?.commit, after.fell?.step, after.fell?.commit], ['held', first, 'back', second]);
	assert.deepEqual(installs(world).slice(before), ['none-1 setup install']);
});

test('the run after one that was killed in its trial removes its copy of the memory', async () => {
	const world = buildsWorld();
	world.commit('kills');
	world.killed('trial');
	const [left, ...more] = leftTrials(world);
	assert.deepEqual(more, []);
	assert.ok(existsSync(join(left!, 'home/.local/share/kalfa/memory/personal/fact.md')));
	assert.equal(liveBuild(world.env)?.commit, undefined);

	world.env.KALFA_REPOSITORY = join(world.home, 'nowhere');
	assert.equal((await world.update()).state, 'offline');
	assert.deepEqual(leftTrials(world), []);
});
