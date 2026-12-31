// A start by a session, for a person to read, whose session host makes the
// session, but whose answer comes too late (ADR 0005): the same command takes the
// session of the first run, also when it shows only then, and starts no second one.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { test } from 'node:test';
import type { AgentHost } from '../../src/core/agent-host.ts';
import { HostRefused } from '../../src/core/errors.ts';
import { readLine } from '../../src/core/line-of-work.ts';
import { machineCacheDir } from '../../src/core/machine-paths.ts';
import { tryFileLock } from '../../src/core/memory/home-lock.ts';
import { readRecord } from '../../src/core/task-store.ts';
import { ready } from '../../test/card-fixtures.ts';
import { lateHost, letPass, marks, showsAfterLook, starts, TOO_LATE } from '../../test/late-fixtures.ts';
import { inSession, named, orchestrator, ownMachine, worker } from '../../test/request-fixtures.ts';

const WORK = ['Find', 'what is slow', '--done-when', 'the cause is named'];
const CARD = ['--note', 'aa01'];
const KINDS: [string, string[], typeof worker][] = [
	['a worker on a branch', ['--branch', 'feat/own'], worker],
	['a worker with a name', ['--name', 'feat-own'], worker],
	['an orchestrator', ['--name', 'feat-own'], orchestrator],
];

for (const [what, where, command] of KINDS) {
	for (const [source, more, machine] of [['a goal', WORK, ownMachine], ['a card', CARD, ready]] as const) {
		for (const [when, isLater] of [['before the same command runs again', false], ['while the same command looks for it', true]] as const) {
			test(`${what} from ${source}: a session that shows ${when} is taken, and none starts beside it`, async () => {
				const setup = await machine();
				const { base, infra, main, repo, host, calls, sessions } = setup;
				const late = lateHost(setup);
				const run = (env: NodeJS.ProcessEnv = main, by = host) => command(infra, env, [...where, ...more], by);
				assert.match((await run(main, late.host)).error ?? '', /could not start the \w+ session: .*context deadline exceeded.*the same command can run again$/);
				const { id, dir } = late.made[0]!;
				if (!isLater) late.show();
				const { out, error } = await run(inSession(base, 'i2'), isLater ? showsAfterLook(host, late.show) : host);
				assert.equal(error, undefined);
				assert.match(out, new RegExp(`^booster session ${id} came late, from an earlier run of this start: it has Task feat-own now, and no second one was started$`, 'm'));
				assert.match(out, new RegExp(`^Started \\w+ session ${id} of Agent infra in ${dir} on Task feat-own\\.$`, 'm'));
				assert.deepEqual([readLine(base, named(id))?.task, readLine(base, named(id))?.repo], ['feat-own', dir]);
				const { header } = readRecord(repo.main, 'feat-own', base)!;
				assert.deepEqual([header.starter, header.session], [named('i2'), where[0] === '--name' ? named(id) : undefined], 'the result goes to the session that ran it now');
				assert.deepEqual([starts({ calls }), marks(setup), sessions.filter((session) => session.id === id).length], [1, [], 1]);
				assert.match((await run()).error ?? '', /already (works on Task feat-own|works in)/, 'one more run is refused as after any start');
				assert.equal(starts({ calls }), 1);
			});
		}
	}
}

test('a host that started none starts one at the next run: at once where it said so, else when no session can come any more', async () => {
	await Promise.all(KINDS.map(async ([what, where, command]) => {
		const setup = ownMachine();
		const run = (host: AgentHost) => command(setup.infra, setup.main, [...where, ...WORK], host);
		const failing = (error: Error): AgentHost => ({ ...setup.host, start: () => { throw error; } });
		assert.match((await run(failing(TOO_LATE))).error ?? '', /deadline exceeded/, what);
		letPass(setup);
		assert.match((await run(failing(new HostRefused('booster is full')))).error ?? '', /booster is full/, what);
		const asked = Date.now();
		assert.equal((await run(setup.host)).error, undefined, what);
		assert.ok(Date.now() - asked < 20_000, `${what}: it does not wait for a session that cannot come`);
		assert.deepEqual([starts(setup), marks(setup)], [1, []], what);
	}));
});

test('two workers with a name whose sessions both come late: each one gets its own', async () => {
	const setup = ownMachine();
	const { base, infra, main, repo, host } = setup;
	const late = lateHost(setup, () => letPass(setup));
	const run = (name: string, by: AgentHost) => worker(infra, main, ['--name', name, ...WORK], by);
	await run('one', late.host);
	const first = late.made[0]!.id;
	late.show();
	assert.match((await run('two', late.host)).error ?? '', /deadline exceeded/);
	const second = late.made[0]!.id;
	late.show();
	const { out } = await run('two', host);
	assert.match(out, new RegExp(`^booster session ${second} came late`, 'm'));
	assert.match((await run('one', host)).error ?? '', new RegExp(`worker session ${first} already works on Task one`));
	assert.deepEqual(['one', 'two'].map((task) => readRecord(repo.main, task, base)!.header.session), [named(first), named(second)]);
	assert.deepEqual([starts(setup), marks(setup)], [2, []]);
});

test('a late session on a branch is no way round the refusals of a start: a closed Task, and one of other work', async () => {
	const setup = ownMachine();
	const { infra, main, host } = setup;
	const late = lateHost(setup);
	await worker(infra, main, ['--branch', 'feat/own', ...WORK], late.host);
	late.show();
	assert.match((await worker(infra, main, ['--name', 'feat-own', ...WORK], host)).error ?? '', /Task 'feat-own' exists \(open, and is no worker's with a name\)/);
	assert.match((await orchestrator(infra, main, ['--name', 'feat-own', ...WORK], host)).error ?? '', /Task 'feat-own' exists \(open, and is no orchestrator's\)/);
	assert.equal(starts(setup), 1);
});

test('workers on branches start side by side: none waits for another start on this machine', async () => {
	const { base, infra, main, host } = ownMachine();
	const lock = tryFileLock(join(machineCacheDir(base), 'starts', 'start.lock'))!;
	try {
		const asked = Date.now();
		assert.equal((await worker(infra, main, ['--branch', 'feat/own', ...WORK], host)).error, undefined);
		assert.ok(Date.now() - asked < 20_000);
	} finally {
		lock.release();
	}
});
