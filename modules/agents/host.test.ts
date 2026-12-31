// What kalfa reads of a session in booster, and how it gives one a prompt only
// when the agent takes it at once. booster is a function here.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { boosterAgentHost } from '../../src/core/agent-host.ts';

const fails = (status: number, stderr: string) => Object.assign(new Error('Command failed'), { status, stderr });

test('a session is idle when its turn has ended and nothing runs on, asks while booster waits for the user, and is at work in every other state', () => {
	const doing = (more: object) => {
		const [session] = boosterAgentHost(() => JSON.stringify([{ id: 's', dir: '/r', kind: 'claude', kalfaRole: 'worker', ...more }])).sessions();
		return [session!.doing, session!.ended];
	};
	assert.deepEqual(doing({ status: { state: 'idle' } }), ['idle', undefined]);
	assert.deepEqual(doing({ status: { state: 'idle', background: 0 } }), ['idle', undefined]);
	assert.deepEqual(doing({ status: { state: 'idle', background: 1 } }), ['working', undefined]);
	assert.deepEqual(doing({ status: { state: 'waiting', detail: 'a question' } }), ['asking', undefined]);
	for (const state of ['starting', 'working', 'one of a newer booster']) assert.deepEqual(doing({ status: { state } }), ['working', undefined]);
	assert.deepEqual(doing({}), [undefined, undefined], 'an older booster does not say it');
	assert.deepEqual(doing({ status: { state: 'idle' }, stopped: { at: '2026-12-31T12:00:00Z', asleep: true } }), ['idle', true]);
});

test('a prompt wakes a session that sleeps and each conversation; another one whose program ended needs the user', () => {
	const rests = (more: object) => {
		const [session] = boosterAgentHost(() => JSON.stringify([{ id: 's', dir: '/r', kind: 'claude', kalfaRole: 'worker', ...more }])).sessions();
		return [session!.ended, session!.needsUser];
	};
	const at = '2026-12-31T12:00:00Z';
	assert.deepEqual(rests({}), [undefined, undefined]);
	assert.deepEqual(rests({ stopped: null }), [undefined, undefined]);
	assert.deepEqual(rests({ stopped: { at, asleep: true } }), [true, undefined]);
	assert.deepEqual(rests({ stopped: { at, why: 'no login' } }), [true, true]);
	assert.deepEqual(rests({ stopped: { at }, kalfaRole: 'conversation' }), [true, undefined]);
});

test('a session has the owner that booster names, and none where the field is missing or not as it should be', () => {
	const owner = (more: object) => boosterAgentHost(() => JSON.stringify([{ id: 's', dir: '/r', ...more }])).sessions()[0]!.owner;
	assert.equal(owner({ owner: { session: 'o1', question: 'Which one?' } }), 'o1');
	for (const more of [{}, { owner: null }, { owner: {} }, { owner: { session: '' } }, { owner: { session: 5 } }, { owner: 'o1' }, { owner: ['o1'] }]) assert.equal(owner(more), undefined, JSON.stringify(more));
});

test('a prompt for an agent that is ready is typed or refused, and one of an older booster goes the plain way', () => {
	const runs: string[][] = [];
	const host = (error?: Error) =>
		boosterAgentHost((args) => {
			runs.push(args);
			if (error && args.includes('-if-ready')) throw error;
			return '';
		});
	assert.equal(host().promptIfReady('s', 'go on'), undefined);
	assert.equal(host(fails(3, 'not ready: the agent works\n')).promptIfReady('s', 'go on'), 'the agent works');
	assert.throws(() => host(fails(1, '2026/12/26 10:00:00 no such session\n')).promptIfReady('s', 'go on'), /^KalfaError: booster prompt: no such session$/);
	assert.deepEqual(runs, Array(3).fill(['prompt', '-if-ready', 's', 'go on']));
	assert.equal(host(fails(2, 'usage: booster prompt …')).promptIfReady('s', 'go on'), undefined);
	assert.deepEqual(runs.at(-1), ['prompt', 's', 'go on']);
});
