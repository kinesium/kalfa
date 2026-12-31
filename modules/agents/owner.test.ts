import assert from 'node:assert/strict';
import { existsSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import type { HostAgentSession } from '../../src/core/agent-host.ts';
import { ownerHere } from '../../src/core/delegation.ts';
import { dispatch } from '../../src/core/dispatcher.ts';
import { withModules } from '../../test/fakes.ts';
import { tempDir } from '../../test/helpers.ts';
import { agentEnv, fakeHost, handlerContext, machine, orchestrator, ownArgs, ownMachine, promptsOf, request, worker } from '../../test/request-fixtures.ts';
import { ownsParts } from './owner.ts';

const { base, infra } = machine();
const QUESTION = { harness: 'fake', cwd: infra, sessionId: 's', name: 'question.before', tool: 'AskUserQuestion' } as const;

const listing = (...sessions: object[]): string => `echo '${JSON.stringify(sessions.map((session) => ({ dir: infra, kind: 'claude', ...session })))}'`;
const OWNED = listing({ id: 'o1', kalfaRole: 'orchestrator' }, { id: 's1', kalfaRole: 'worker', owner: { session: 'o1' } });

const PATH = process.env.PATH;

async function ask(script: string, role = 'worker', more: NodeJS.ProcessEnv = {}) {
	const bin = tempDir();
	writeFileSync(join(bin, 'booster'), `#!/bin/sh\necho "$*" > '${bin}/asked'\n${script}\n`, { mode: 0o755 });
	process.env.PATH = `${bin}:${PATH}`;
	try {
		const { block, notice } = await dispatch(QUESTION, withModules('planner', 'agents'), handlerContext(infra, { ...agentEnv(base, 's1', role), PATH: process.env.PATH, ...more }));
		return { block, notice, asked: existsSync(join(bin, 'asked')) };
	} finally {
		process.env.PATH = PATH;
	}
}

const RUNS = { block: [], notice: [], asked: true };
const RUNS_UNASKED = { ...RUNS, asked: false };

test('a session with an owner is refused the question tool, and the refusal gives the way out', async () => {
	for (const role of ['worker', 'request']) {
		const { block } = await ask(OWNED, role);
		assert.equal(block.length, 1, role);
		for (const words of [/^kalfa agents refused: .*\(AskUserQuestion\)/, /End your turn with the question as its last paragraph, with its background, the options and your recommendation/, /The owner gets it and answers with a prompt/, /Never send the user to another session/]) assert.match(block[0]!, words);
	}
});

test('without an owner the question tool runs: an older booster, an owner of another session alone, a session that booster does not list', async () => {
	for (const script of [listing({ id: 's1', kalfaRole: 'worker' }), listing({ id: 's1' }, { id: 's2', owner: { session: 's1' } }), listing({ id: 's2', owner: { session: 'o1' } }), 'echo "[]"']) assert.deepEqual(await ask(script), RUNS, script);
});

test('with no answer from booster the question tool runs: a fault, no list, no booster, a session that booster did not start', async () => {
	for (const script of ['echo "no core" >&2; exit 1', 'echo "{}"', 'echo "not json"', 'exit 0']) assert.deepEqual(await ask(script), RUNS, script);
	assert.deepEqual(await ask(OWNED, 'worker', { PATH: tempDir() }), RUNS_UNASKED, 'no booster on the PATH');
	assert.deepEqual(await ask(OWNED, 'worker', { BOOSTER_SESSION_ID: undefined, BOOSTER_SOCKET: undefined }), RUNS_UNASKED, 'no session of booster');
	assert.deepEqual(await ask(OWNED, 'worker', { BOOSTER_SESSION_ID: undefined, BOOSTER_SOCKET: undefined, HERDR_ENV: '1', HERDR_PANE_ID: 's1' }), RUNS_UNASKED, 'a pane of Herdr with the same id');
});

test('a booster that does not answer in time holds the question up for two seconds at most, and then it runs', async () => {
	const start = Date.now();
	assert.deepEqual(await ask('exec sleep 30'), RUNS);
	assert.ok(Date.now() - start < 9_000, 'before the harness gives up the hook');
});

test('the owner is that of this very session of the host', () => {
	const sessions: HostAgentSession[] = [{ id: 's1', dir: infra, owner: 'o1' }, { id: 's2', dir: infra }];
	const { host } = fakeHost(sessions);
	assert.equal(ownerHere(agentEnv(base, 's1', 'worker'), () => host), 'o1');
	assert.equal(ownerHere(agentEnv(base, 's2', 'worker'), () => host), undefined);
	assert.equal(ownerHere(base, () => host), undefined);
});

const ASKS_OWNER = /This work is a part, and the session that started it is its owner, which you ask in place of the user.*Never send the user to another session\..*is the owner's to do after that yes.*Once the owner has ended/;

test('the first prompt of a worker says that it asks its owner where an owner starts it, and not where a main session does', async () => {
	assert.deepEqual([undefined, 'main', 'conversation', 'worker', 'orchestrator', 'request'].map(ownsParts), [false, false, false, true, true, true]);

	const own = ownMachine();
	assert.equal((await worker(own.infra, own.main, ownArgs(), own.host)).error, undefined);
	assert.doesNotMatch(promptsOf(own.calls)[0]!, /its owner/);

	assert.equal((await orchestrator(own.infra, own.main, ['--name', 'whole', 'Do the whole', '--done-when', 'it works'], own.host)).error, undefined);
	assert.doesNotMatch(promptsOf(own.calls)[1]!, /its owner/);

	const lead = own.sessions.at(-1)!.id;
	for (const args of [ownArgs('feat/part'), ['--name', 'look', 'Look', '--done-when', 'it is seen']]) {
		assert.equal((await worker(own.infra, agentEnv(own.base, lead, 'orchestrator'), args, own.host)).error, undefined);
		const prompt = promptsOf(own.calls).at(-1)!;
		assert.match(prompt, ASKS_OWNER);
		assert.doesNotMatch(prompt, /autonomous|\n/);
	}
});

test('the first prompt of a request session says it where a session with work of its own asked, and not where a main session did', async () => {
	for (const [role, isPart] of [['orchestrator', true], ['main', false]] as const) {
		const own = ownMachine();
		const { host, calls, sessions } = fakeHost([{ id: 'a1', dir: own.infra, agent: 'infra', role }], { 'github.com/o/infra': own.repo.main, 'github.com/o/tools': own.tools });
		let env = agentEnv(own.base, 'a1', role);
		if (role === 'orchestrator') {
			assert.equal((await orchestrator(own.infra, own.main, ['--name', 'whole', 'Do the whole', '--done-when', 'it works'], own.host)).error, undefined);
			const { id } = own.sessions.at(-1)!;
			sessions[0]!.id = id;
			env = agentEnv(own.base, id, role);
		}
		assert.equal((await request(own.infra, env, ['new', '--to', 'tools', '--summary', 'A field'], 'What: …', host)).error, undefined);
		const prompt = promptsOf(calls)[0]!;
		assert.match(prompt, /^kalfa request a-field: .*then take it at once/);
		assert.equal(/leads the work that this request is a part of, so ask it in place of the user: kalfa agents request ask a-field, /.test(prompt), isPart, role);
		assert.ok(!prompt.includes('\n'));
	}
});
