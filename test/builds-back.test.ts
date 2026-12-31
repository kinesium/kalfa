// `kalfa setup update back` (ADR 0009): the version before is one command away.
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { buildsWorld, runUpdate } from './builds-fixtures.ts';

test('one command goes back; the commit does not come back by itself, the next one does', async () => {
	const world = buildsWorld();
	const first = (await world.update()).live!.commit!;
	const second = world.commit('none');
	const live = (await world.update()).live!;
	assert.equal(live.commit, second);

	const back = await world.update('back');
	assert.deepEqual([back.live?.commit, back.state, back.fell?.step, back.fell?.commit], [first, 'held', 'back', second]);
	assert.ok(back.live!.since > live.since, 'the switch has a time of its own');
	assert.deepEqual(back.live?.installed, [{ name: 'claude', changes: ['skills: link none-1'] }], 'the skills follow it');
	assert.equal((await world.update()).live?.commit, first);
	assert.equal((await world.update('back')).refused?.reason, 'no-before');

	world.commit({ 'docs/plan.md': 'a page\n' });
	assert.equal((await world.update()).state, 'held', 'the same kalfa with another page');
	assert.equal((await world.update('--again')).live?.commit, world.git('rev-parse', 'HEAD'));
	const third = world.commit('none');
	assert.equal((await world.update()).live?.commit, third);
});

test('the version before takes over when the live one answers nothing and left its state broken', async () => {
	const world = buildsWorld();
	const first = (await world.update()).live!.commit;
	world.commit('none');
	const { before, live } = await world.update();
	writeFileSync(live!.program, '#!/bin/sh\nexit 1\n');
	writeFileSync(join(world.home, '.local/share/kalfa/builds.json'), 'half of a sta');
	const { out } = await runUpdate(['back', '--json'], world.env, join(before!.program, '../..'));
	assert.equal(JSON.parse(out).live.commit, first);
});
