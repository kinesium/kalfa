// A dev build that is broken falls in its trial (ADR 0009), and nothing of it ever
// runs in the home of the sessions.
import assert from 'node:assert/strict';
import { readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { bringNewest } from '../src/core/builds/builder.ts';
import { liveBuild, versionsFolder } from '../src/core/builds/folder.ts';
import { asOnlyRun, readBuilds } from '../src/core/builds/state.ts';
import { buildsWorld, type Fault, type World } from './builds-fixtures.ts';

const versions = ({ env }: World): string[] => readdirSync(versionsFolder(env)).filter((name) => name !== 'current').sort();
const RELEASE = '1.0.0';

for (const [fault, step, reason] of [
	['build', 'build', /a name that is nowhere/],
	['smoke', 'empty-home', /FAIL {2}hooks fire: no answer/],
	['reads-nothing', 'memory', /finds none of the 1 tasks/],
	['writes', 'memory', /a command that only reads changed memory\/personal\/fact\.md/],
	['hook', 'memory', /the hook session\.start/],
	['update', 'memory', /setup update state/],
] satisfies [Fault, string, RegExp][]) {
	test(`a build that is broken (${fault}) falls in its trial, and nothing of it ever ran in the home of the sessions`, async () => {
		const world = buildsWorld();
		const broken = world.commit(fault);
		const calls = world.calls().length;
		const after = await world.update();
		assert.deepEqual([after.state, after.fell?.commit, after.fell?.step], ['held', broken, step]);
		assert.match(after.fell!.reason, reason);
		assert.equal(after.live?.kind, 'release');
		assert.equal(world.calls().length, calls);
		assert.deepEqual(versions(world), [RELEASE]);
		assert.deepEqual((await world.update()).fell, after.fell, 'it does not come back, and is told once');
	});
}

test('the commit after one that fell gets a trial of its own', async () => {
	const world = buildsWorld();
	world.commit('smoke');
	const { code, err } = await world.say();
	assert.equal(code, 1);
	assert.match(err, /fell \(empty-home\): FAIL/);
	const next = world.commit('none');
	const { live, fell } = await world.update();
	assert.deepEqual([live?.commit, fell], [next, undefined]);
});

test('a build that hangs gets one more go, and falls the second time', () => {
	const world = buildsWorld();
	const commit = world.commit('hangs');
	const look = () => {
		assert.ok(bringNewest({ env: world.env, root: liveBuild(world.env)!.dir, adapters: [], tell: () => {}, smokeMs: 1500 }));
		return readBuilds(world.env);
	};
	const first = look();
	assert.deepEqual([first.pause?.state, first.fell], ['waiting', undefined]);
	assert.match(first.pause!.reason, /ran out of time \(empty-home\): it did not end in 2 s; it gets one more go/);
	const second = look();
	assert.deepEqual([second.pause, second.fell?.commit, second.fell?.step], [undefined, commit, 'empty-home']);
	assert.deepEqual(versions(world), [RELEASE]);
});

test('a build whose install fails after the switch gives way to the version before', async () => {
	const world = buildsWorld();
	world.commit('install');
	const after = await world.update();
	assert.deepEqual([after.live?.kind, after.fell?.step], ['release', 'install']);
	assert.match(after.fell!.reason, /the settings are gone/);
	assert.match(world.calls().at(-1)!, /^none-1 setup install$/);
	assert.deepEqual(versions(world), [RELEASE]);
});

test('an install that fails with the version before too is no fault of the build', async () => {
	const world = buildsWorld();
	const commit = world.commit('none');
	writeFileSync(join(world.home, 'no-install'), '');
	const after = await world.update();
	assert.deepEqual([after.live?.commit, after.fell], [commit, undefined]);
});

test('one run at a time: the others say that it goes on, and the way back does not wait for it', async () => {
	const world = buildsWorld();
	await world.update();
	let during: ReturnType<World['update']>[] = [];
	asOnlyRun(world.env, () => void (during = [world.update('state'), world.update(), world.update('try', 'develop'), world.update('back')]));
	const [state, update, tried, back] = await Promise.all(during);
	assert.deepEqual([state!.busy, update!.busy, tried!.refused?.reason, back!.live?.kind], [true, true, 'busy', 'release']);
	assert.equal((await world.update('state')).busy, undefined);
});
