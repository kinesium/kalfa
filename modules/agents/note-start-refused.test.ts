// Why the session host's start from a Note starts nothing (ADR 0005): the reasons
// that a program reads, the exit codes, and that nothing is left behind.
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import type { AgentHost } from '../../src/core/agent-host.ts';
import { UnknownRole } from '../../src/core/agent-host.ts';
import { HostRefused, KalfaError } from '../../src/core/errors.ts';
import { tryFileLock } from '../../src/core/memory/home-lock.ts';
import { machineCacheDir } from '../../src/core/machine-paths.ts';
import { loadSettings, settingsPath } from '../../src/core/settings.ts';
import { adapters } from '../../src/adapters/index.ts';
import { KEY, ready } from '../../test/card-fixtures.ts';
import { HERE, orchestrator, ownArgs, worker } from '../../test/request-fixtures.ts';
import type { StartReason } from './json.ts';
import { startFromNote } from './note-start.ts';

type Setup = Awaited<ReturnType<typeof ready>>;
const BRANCH = ['--branch', 'feat/own'];
const settingsText = ({ base }: Setup, change: (text: string) => string) => writeFileSync(settingsPath(base), change(readFileSync(settingsPath(base), 'utf8')));
const failing = (host: AgentHost, more: Partial<AgentHost>): AgentHost => ({ ...host, ...more });
const thrown = (error: Error) => () => {
	throw error;
};

test('each reason that lasts, with nothing started and the Note as it was', async () => {
	const cases: [StartReason, (setup: Setup) => unknown, RegExp][] = [
		['not-ready', ({ set }) => set({ state: 'inbox' }), /not in Ready, and the user alone does either/],
		['not-ready', ({ set }) => set({ state: 'deferred' }), /not in Ready/],
		['closed', ({ set }) => set({ state: 'dropped', result: 'No' }), /it is dropped/],
		['no-project', ({ set }) => set({ key: null }), /it is of no project/],
		['no-agent', ({ set }) => set({ key: 'github.com/o/nobody' }), /no Agent owns github\.com\/o\/nobody/],
		['project-closed', async ({ set, setRegistry }) => { await set({ state: 'inbox', mode: 'autonomous' }); setRegistry((text) => text.replace('    autonomous: true\n', '')); }, /is closed to autonomous work/],
		['other-machine', (setup) => settingsText(setup, (text) => text.replace(`machine: ${HERE}`, 'machine: desk')), /moved it to Ready on one, which is the machine that starts it/],
		['incomplete', ({ set }) => set({ state: 'inbox', mode: 'autonomous' }).then(() => set({ goal: null })), /cannot start before it has a goal/],
		['has-task', ({ set }) => set({ task: { id: 'feat-other' } }), /it has a Task already: feat-other, which is not on this machine/],
		['name-taken', ({ infra, main, host, calls }) => worker(infra, main, ownArgs('feat/own'), host).then(() => { calls.length = 0; }), /exists and is of other work/],
		['module-off', (setup) => settingsText(setup, (text) => text.replace('[agents]', '[]')), /agents Module is not on/],
	];
	await Promise.all(cases.map(async ([reason, change, says], at) => {
		const setup = await ready();
		await change(setup);
		const before = await setup.get();
		const { code, doc, error } = await setup.byHost(BRANCH);
		const what = `${at}: ${reason}`;
		assert.deepEqual([code, doc?.action, doc?.refused?.reason], [1, 'start', reason], `${what}: ${error}`);
		assert.match(doc!.refused!.message, says, what);
		assert.equal(doc!.refused!.message, error, 'the same words are on stderr');
		assert.deepEqual([setup.calls, await setup.get()], [[], before], what);
	}));
});

test('a Note that is not there, a repository that the host does not list, a host that is away and one that is too old', async () => {
	const setup = await ready();
	const { host, byHost, calls } = setup;
	const reasonOf = async (more: Partial<AgentHost>, args = BRANCH) => (await byHost(args, { host: failing(host, more) })).doc!.refused!;
	assert.equal((await reasonOf({}, ['--note', 'zz99', ...BRANCH])).reason, 'unknown-note');
	assert.equal((await reasonOf({ folderOf: () => undefined })).reason, 'not-in-booster');
	assert.equal((await reasonOf({ folderOf: thrown(new KalfaError('no core')) })).reason, 'no-host');
	assert.equal((await reasonOf({ sessions: thrown(new KalfaError('no core')) })).reason, 'no-host');
	assert.equal((await setup.get()).task, undefined, 'none of them ties the Note');
	const refused = await reasonOf({ start: thrown(new HostRefused('booster is full')) });
	assert.deepEqual([refused.reason, refused.task], ['not-started', 'feat-own']);
	assert.equal((await reasonOf({ start: thrown(new UnknownRole("'worker' is not a role")) })).reason, 'old-host');
	assert.deepEqual([(await setup.tasks()), calls], [['feat-own'], []], 'the Task is made once, and no session');
	assert.equal((await byHost(BRANCH)).doc!.how, 'started');
	assert.equal((await byHost(['--branch', 'feat/two'])).doc!.refused!.reason, 'has-task');
});

test('a machine with no session host says so', async () => {
	const { outside, base } = await ready();
	const { code, out } = await worker(outside, base, ['--note', 'aa01', ...BRANCH, '--json']);
	assert.deepEqual([code, JSON.parse(out).refused.reason], [1, 'no-host']);
});

test('a card that the user moves back, moves to Ready anew or writes to while its worktree is made starts nothing', async () => {
	const cases: [StartReason, object[]][] = [
		['not-ready', [{ state: 'inbox' }]],
		['changed', [{ state: 'inbox' }, { state: 'ready' }]],
		['changed', [{ goal: 'Make it light' }]],
	];
	await Promise.all(cases.map(async ([reason, changes]) => {
		const setup = await ready();
		const todo = [...changes];
		const versions = [(await setup.get()).version];
		const during = failing(setup.host, {
			sessions: () => {
				for (const change of todo.splice(0)) versions.push(setup.setNow(versions.at(-1)!, change));
				return setup.host.sessions();
			},
		});
		const { code, doc } = await setup.byHost(BRANCH, { host: during });
		assert.deepEqual([code, doc!.refused!.reason], [1, reason], JSON.stringify(changes));
		assert.deepEqual([setup.calls, (await setup.get()).task, await setup.tasks()], [[], undefined, []]);
		const again = await setup.byHost(BRANCH);
		assert.equal(again.doc!.how ?? again.doc!.refused!.reason, reason === 'changed' ? 'started' : 'not-ready', 'the same call later goes by what the card says then');
	}));
});

test('one start at a time on a machine: the next one waits for it, and says so when that takes too long', async () => {
	const { base, byHost, calls, host } = await ready();
	const path = join(machineCacheDir(base), 'starts', 'start.lock');
	const held = tryFileLock(path)!;
	const order = { note: 'aa01', role: 'worker', where: { branch: 'feat/own' } } as const;
	const deps = { env: base, host, settings: loadSettings(base), adapters, now: new Date().toISOString(), findsSession: true };
	await assert.rejects(startFromNote(order, {}, { ...deps, waitMs: 300 }), { name: 'Refusal', reason: 'busy' });
	assert.deepEqual(calls, []);
	const waits = byHost(BRANCH);
	setTimeout(() => held.release(), 300);
	assert.equal((await waits).doc!.how, 'started');
	assert.equal(calls.length, 1);
});

test('a wrong command line has the exit code 2 and no document', async () => {
	const { base, byHost, calls, host, infra, main, outside } = await ready();
	const wrong: [string[], object?][] = [
		[[]],
		[[...BRANCH, '--name', 'x']],
		[[...BRANCH, '--starter', 'a b']],
		[[...BRANCH, '--done-when', 'x']],
		[BRANCH, { text: 'x'.repeat(32_001) }],
		[['--name', '///']],
	];
	for (const [args, more] of wrong) {
		const { code, out } = await byHost(args, more);
		assert.deepEqual([code, out], [2, ''], args.join(' '));
	}
	assert.equal((await byHost(['--branch', 'x'], { command: orchestrator })).code, 2);
	for (const args of [['--json'], ['--starter', 'i2']]) assert.equal((await worker(infra, main, [...ownArgs(), ...args], host)).code, 2, 'only a start from a Note has them');
	assert.equal((await worker(outside, base, ownArgs(), host)).code, 1, 'other work needs a session, as before');
	assert.deepEqual(calls, []);
	assert.equal((await byHost(BRANCH, { text: 'x'.repeat(32_000) })).code, 0);
});

test('a session of another Agent does not start the card', async () => {
	const { app, base, calls, host } = await ready();
	const env = { ...base, BOOSTER_SESSION_ID: 'w1', BOOSTER_SOCKET: '/run/booster.sock', KALFA_AGENT: 'work', KALFA_AGENT_ROLE: 'main' };
	const { code, out } = await worker(app, env, ['--note', 'aa01', ...BRANCH, '--json'], failing(host, { folderOf: () => app }));
	assert.deepEqual([code, JSON.parse(out).refused.reason, calls], [1, 'other', []]);
	assert.ok(JSON.parse(out).refused.message.includes(KEY));
	
});

test('where the Module is off a session is refused as by any command of it, with a document only for --json', async () => {
	const setup = await ready();
	const { calls, host, infra, main } = setup;
	settingsText(setup, (text) => text.replace('[agents]', '[]'));
	const off = /^the Module agents is off here\nTurn it on: kalfa setup enable agents/;
	for (const [command, args] of [[worker, ownArgs()], [worker, ['--for', 'a-thread', ...ownArgs()]], [worker, ['--note', 'aa01', ...BRANCH]], [orchestrator, ['--name', 'x', 'Do it', '--done-when', 'done']]] as const) {
		const { code, out, error } = await command(infra, main, [...args], host);
		assert.deepEqual([code, out], [1, ''], args.join(' '));
		assert.match(error!, off);
	}
	const { doc } = await setup.byHost(BRANCH, { env: main });
	assert.equal(doc!.refused!.reason, 'module-off');
	assert.deepEqual(calls, []);
});
