// A start from a Note whose session host makes the session, but whose answer
// comes too late or breaks (ADR 0005): the same call finds the session of the
// first one, also when it shows only then, and a host that started none starts
// one at the next call.
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { contractHost } from '../../src/contract/host.ts';
import { type AgentHost, boosterAgentHost, type HostAgentSession } from '../../src/core/agent-host.ts';
import { HostRefused, KalfaError } from '../../src/core/errors.ts';
import { sessionHere } from '../../src/core/host-session.ts';
import { readLine } from '../../src/core/line-of-work.ts';
import { machineCacheDir } from '../../src/core/machine-paths.ts';
import { ready, WORK } from '../../test/card-fixtures.ts';
import { named, orchestrator, worker } from '../../test/request-fixtures.ts';

type Setup = Awaited<ReturnType<typeof ready>>;
const KINDS: [string, string[], typeof worker][] = [
	['a branch', ['--branch', 'feat/own'], worker],
	['a name', ['--name', 'feat-own'], worker],
	['an orchestrator', ['--name', 'feat-own'], orchestrator],
];
const TOO_LATE = new KalfaError('booster new: Post "http://core/api/sessions": context deadline exceeded (Client.Timeout exceeded while awaiting headers)');
const marksDir = ({ base }: Setup) => join(machineCacheDir(base), 'starts');
const marks = (setup: Setup) => readdirSync(marksDir(setup)).filter((name) => name.endsWith('.json'));
const letPass = (setup: Setup) => {
	for (const name of marks(setup)) {
		const path = join(marksDir(setup), name);
		writeFileSync(path, readFileSync(path, 'utf8').replace(/"at":\s*"[^"]*"/, '"at": "2026-01-01T00:00:00.000Z"'));
	}
};
const starts = ({ calls }: Setup) => calls.filter(([what]) => what === 'start').length;

/** The host, which makes the session and then fails after a long wait; the session is in its list from `show` on. */
function late(setup: Setup): { host: AgentHost; made: HostAgentSession[]; show: () => void } {
	const { host, sessions } = setup;
	const made: HostAgentSession[] = [];
	const start: AgentHost['start'] = (...order) => {
		host.start(...order);
		made.push(sessions.pop()!);
		letPass(setup);
		throw TOO_LATE;
	};
	return { host: { ...host, start }, made, show: () => void sessions.push(...made.splice(0, 1)) };
}

for (const [what, args, command] of KINDS) {
	for (const [when, showsIn] of [['before the same call comes again', 0], ['while the same call looks for it', 700]] as const) {
		test(`${what}: a session that shows ${when} is found, and none starts beside it`, async () => {
			const setup = await ready();
			const { host, made, show } = late(setup);
			const first = await setup.byHost(args, { host, command });
			assert.deepEqual([first.code, first.doc!.refused!.reason, first.doc!.refused!.task], [1, 'not-started', 'feat-own']);
			const { id, dir } = made[0]!;
			if (showsIn) setTimeout(show, showsIn);
			else show();
			for (const run of [1, 2]) {
				const { doc } = await setup.byHost(args, { command });
				assert.deepEqual([doc!.how, doc!.session, doc!.dir, doc!.task], ['here', named(id), dir, 'feat-own'], `run ${run}`);
			}
			assert.equal(readLine(setup.base, sessionHere('booster', id, setup.base))?.task, 'feat-own');
			if (args[0] === '--name') assert.deepEqual(setup.record('feat-own')!.header.session, named(id));
			assert.deepEqual([starts(setup), await setup.tasks(), marks(setup)], [1, ['feat-own'], []]);
		});
	}
}

test('a host that started none starts one at the next call: at once where it said so, else when no session can come any more', async () => {
	await Promise.all(KINDS.map(async ([what, args, command]) => {
		const setup = await ready();
		const failing = (error: Error): AgentHost => ({ ...setup.host, start: () => { throw error; } });
		assert.equal((await setup.byHost(args, { host: failing(TOO_LATE), command })).doc!.refused!.reason, 'not-started', what);
		letPass(setup);
		assert.equal((await setup.byHost(args, { host: failing(new HostRefused('booster is full')), command })).doc!.refused!.reason, 'not-started', what);
		const asked = Date.now();
		assert.equal((await setup.byHost(args, { command })).doc!.how, 'started', what);
		assert.ok(Date.now() - asked < 20_000, `${what}: it does not wait for a session that cannot come`);
		assert.deepEqual([starts(setup), await setup.tasks(), marks(setup)], [1, ['feat-own'], []], what);
	}));
});

test('a call that stops before it asks the host again leaves the late session to be found by the next one', async () => {
	const setup = await ready();
	const { host, made, show } = late(setup);
	const args = ['--name', 'feat-own'];
	await setup.byHost(args, { host });
	letPass(setup);
	const { id } = made[0]!;
	let looks = 0;
	const goesAway: AgentHost = { ...setup.host, sessions: () => { if (looks++) throw new KalfaError('no core'); return setup.sessions; } };
	assert.equal((await setup.byHost(args, { host: goesAway })).doc!.refused!.reason, 'no-host');
	show();
	assert.deepEqual((await setup.byHost(args)).doc!.session, named(id));
	assert.equal(starts(setup), 1);
});

test('two cards with a name whose sessions both come late: each one gets its own', async () => {
	const setup = await ready();
	await setup.apply({ add: { id: 'aa02', key: 'github.com/o/infra', title: 'Light', ...WORK } });
	await setup.set({ state: 'ready' }, 'aa02');
	const [one, two] = [['--name', 'one'], ['--note', 'aa02', '--name', 'two']];
	const { host, made, show } = late(setup);
	await setup.byHost(one!, { host });
	const first = made[0]!.id;
	setTimeout(show, 700);
	assert.equal((await setup.byHost(two!, { host })).doc!.refused!.reason, 'not-started');
	const second = made[0]!.id;
	show();
	assert.deepEqual((await setup.byHost(two!)).doc!.session, named(second));
	assert.deepEqual((await setup.byHost(one!)).doc!.session, named(first));
	assert.deepEqual([setup.record('one')!.header.session, setup.record('two')!.header.session], [named(first), named(second)]);
	assert.deepEqual([starts(setup), marks(setup)], [2, []]);
});

test('a card whose session never came does not keep another one with a name from its start, nor take the session of that one', async () => {
	const setup = await ready();
	await setup.apply({ add: { id: 'aa02', key: 'github.com/o/infra', title: 'Light', ...WORK } });
	await setup.set({ state: 'ready' }, 'aa02');
	const [one, two] = [['--name', 'one'], ['--note', 'aa02', '--name', 'two']];
	await setup.byHost(one!, { host: { ...setup.host, start: () => { throw TOO_LATE; } } });
	letPass(setup);
	const { host, made, show } = late(setup);
	await setup.byHost(two!, { host });
	const { id } = made[0]!;
	show();
	const { doc } = await setup.byHost(one!);
	assert.equal(doc!.how, 'started');
	assert.notEqual(doc!.session!.id, id);
	assert.deepEqual((await setup.byHost(two!)).doc!.session, named(id));
	assert.equal(starts(setup), 2);
});

test('only an answer of the host itself says that it started none', () => {
	const failure = (host: AgentHost): unknown => {
		try {
			return host.start('/r', 'infra', 'worker', 'p');
		} catch (error) {
			return error;
		}
	};
	const booster = (stderr: string, status = 1) => failure(boosterAgentHost(() => { throw Object.assign(new Error('Command failed: booster new'), { status, stderr }); }));
	const other = (answer: string) => failure(contractHost('casterm', () => answer, {}));
	const saysNo = [booster('2026/12/30 22:00:00 POST /api/sessions: the folder "/r" does not exist\n'), booster('flag provided but not defined: -agent\n', 2), other('{ "protocol": 1, "error": "no room" }')];
	const leavesOpen = [booster(`2026/12/30 22:00:00 ${TOO_LATE.message.replace('booster new: ', '')}\n`), booster('2026/12/30 22:00:00 unexpected EOF\n'), booster(''), other(''), other('{ "protocol": 1 }'), other('{ "id": "n2"')];
	assert.deepEqual(saysNo.map((error) => error instanceof HostRefused), [true, true, true]);
	assert.deepEqual(leavesOpen.map((error) => error instanceof KalfaError && !(error instanceof HostRefused)), leavesOpen.map(() => true));
});
