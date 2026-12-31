// A start from a Note that was cut off (ADR 0005): the same call, at each point
// where the process can end, comes to one Task and one session.
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import type { AgentHost } from '../../src/core/agent-host.ts';
import { sessionHere } from '../../src/core/host-session.ts';
import { readLine } from '../../src/core/line-of-work.ts';
import { machineCacheDir } from '../../src/core/machine-paths.ts';
import { earlierOf } from '../../src/core/task-after.ts';
import { DONE, ready } from '../../test/card-fixtures.ts';
import { agentEnv, cli, end, loseLines, named, orchestrator, worker } from '../../test/request-fixtures.ts';

type Setup = Awaited<ReturnType<typeof ready>>;
const CUT = new Error('the process ended');
const marksDir = ({ base }: Setup) => join(machineCacheDir(base), 'starts');
const marks = (setup: Setup) => readdirSync(marksDir(setup)).filter((name) => name.endsWith('.json'));
/** Runs the start with a host at which the process ends: whatever it says after that, nobody hears it. */
async function cut(setup: Setup, args: string[], more: Partial<AgentHost>, command = worker): Promise<void> {
	const { doc } = await setup.byHost(args, { host: { ...setup.host, ...more }, command }).catch((error) => {
		assert.equal(error, CUT);
		return { doc: undefined };
	});
	assert.notEqual(doc?.how, 'started');
}
/** The start before the cut lies long enough back that the host cannot still be at it. */
const letPass = (setup: Setup) => {
	for (const name of marks(setup)) {
		const path = join(marksDir(setup), name);
		writeFileSync(path, readFileSync(path, 'utf8').replace(/"at":\s*"[^"]*"/, '"at": "2026-01-01T00:00:00.000Z"'));
	}
};
const KINDS: [string, string[], typeof worker][] = [
	['a branch', ['--branch', 'feat/own'], worker],
	['a name', ['--name', 'feat-own'], worker],
	['an orchestrator', ['--name', 'feat-own'], orchestrator],
];

test('before the tie: the next run starts anew', async () => {
	await Promise.all(KINDS.map(async ([what, args, command]) => {
		const setup = await ready();
		await cut(setup, args, { sessions: () => { throw CUT; } }, command);
		assert.deepEqual([(await setup.get()).task, await setup.tasks()], [undefined, []], what);
		assert.equal((await setup.byHost(args, { command })).doc!.how, 'started', what);
		assert.deepEqual([await setup.tasks(), setup.calls.length, marks(setup)], [['feat-own'], 1, []], what);
	}));
});

test('between the tie and the Task: the next run makes the Task, also the second one of a card, which still names the first', async () => {
	const setup = await ready();
	const { base, byHost, host, record, sessions, set, worktree } = setup;
	await set({ task: { id: 'feat-own' } });
	assert.equal((await byHost(['--branch', 'feat/own'])).doc!.how, 'started');
	await cli(host, worktree, agentEnv(base, sessions.at(-1)!.id, 'worker'), ['task', 'close'], DONE.split('**See:')[0]);
	await set({ state: 'inbox' });
	await set({ state: 'ready' });
	const second = ['--branch', 'feat/two'];
	await cut(setup, second, { sessions: () => { throw CUT; } });
	await set({ task: { id: 'feat-two' } });
	assert.equal((await byHost(second)).doc!.how, 'started');
	assert.equal(earlierOf(record('feat-two')!)?.task, 'feat-own');
	assert.deepEqual(marks(setup), []);
});

test('after the Task and before the session: the same Task goes on with one session, for the starter of the last call', async () => {
	await Promise.all(KINDS.map(async ([what, args, command]) => {
		const setup = await ready();
		await cut(setup, args, { start: () => { throw CUT; } }, command);
		assert.deepEqual([await setup.tasks(), (await setup.get()).task], [['feat-own'], { id: 'feat-own' }], what);
		letPass(setup);
		assert.equal((await setup.byHost([...args, '--starter', 'i2'], { command })).doc!.how, 'started', what);
		assert.deepEqual([await setup.tasks(), setup.calls.length, setup.record('feat-own')!.header.starter], [['feat-own'], 1, named('i2')], what);
	}));
});

test('after the session started: it is found, what the first run did not write is written, and nothing starts', async () => {
	await Promise.all(KINDS.map(async ([what, args, command]) => {
		const setup = await ready();
		const { base, byHost, calls, host, record, sessions } = setup;
		await cut(setup, args, { start: (...order) => { host.start(...order); throw CUT; } }, command);
		const { id, dir } = sessions.at(-1)!;
		assert.equal(readLine(base, sessionHere('booster', id, base)), undefined, 'the first run did not come to it');
		for (const run of [1, 2]) {
			const { doc } = await byHost(args, { command });
			assert.deepEqual([doc!.how, doc!.session, doc!.dir, doc!.task], ['here', named(id), dir, 'feat-own'], `${what}, run ${run}`);
		}
		assert.equal(readLine(base, sessionHere('booster', id, base))?.task, 'feat-own', what);
		if (args[0] === '--name') assert.deepEqual(record('feat-own')!.header.session, named(id), what);
		assert.deepEqual([calls.length, marks(setup)], [1, []], what);
	}));
});

test('a session whose line of work is gone is found by the Task that names it, and gets the line back', async () => {
	await Promise.all(KINDS.slice(1).map(async ([what, args, command]) => {
		const setup = await ready();
		await setup.byHost(args, { command });
		const { id } = setup.sessions.at(-1)!;
		loseLines(setup, [id]);
		const { doc } = await setup.byHost(args, { command });
		assert.deepEqual([doc!.how, doc!.session, setup.calls.length], ['here', named(id), 1], what);
		assert.equal(readLine(setup.base, named(id))?.task, 'feat-own', what);
	}));
});

test('a session of the same Agent that was there before, in the same checkout, is not taken for it', async () => {
	const setup = await ready();
	setup.sessions.push({ id: 'old', dir: setup.root, agent: 'infra', role: 'worker' });
	await cut(setup, ['--name', 'feat-own'], { start: () => { throw CUT; } });
	letPass(setup);
	const { doc } = await setup.byHost(['--name', 'feat-own']);
	assert.equal(doc!.how, 'started');
	assert.notEqual(doc!.session!.id, 'old');
});

test('an open Task whose session has ended gets a new one; a session without --json is refused where one lives, as before', async () => {
	await Promise.all(KINDS.map(async ([what, args, command]) => {
		const setup = await ready();
		await setup.byHost(args, { command });
		const first = setup.sessions.at(-1)!.id;
		if (command === worker) assert.match((await worker(setup.infra, setup.main, ['--note', 'aa01', ...args], setup.host)).error ?? '', /already works/, what);
		end(setup.sessions, first);
		const { doc } = await setup.byHost(args, { command });
		assert.deepEqual([doc!.how, doc!.session!.id === first, await setup.tasks()], ['started', false, ['feat-own']], what);
	}));

});
