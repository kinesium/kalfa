import assert from 'node:assert/strict';
import { utimesSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { type AgentHost, boosterAgentHost, isAgentPrompt } from '../../src/core/agent-host.ts';
import { isOperatorHostSession } from '../../src/core/delegation.ts';
import { dispatch } from '../../src/core/dispatcher.ts';
import type { CoreEvent, HandlerResult } from '../../src/core/events.ts';
import { projectKey } from '../../src/core/memory/home.ts';
import { memoryHome } from '../../src/core/memory/homes.ts';
import { readRecord } from '../../src/core/task-store.ts';
import { leaveResult, resultsDir, waitingResults } from '../../src/core/waiting-results.ts';
import { registry } from '../../test/fakes.ts';
import { gitRepo } from '../../test/helpers.ts';
import { end, fakeHost, handlerContext, inSession, lookingWorker, machine, named, orchestrator, ownArgs, ownClose, ownMachine, promptsOf, request, worker } from '../../test/request-fixtures.ts';
import { sessionStartHandler, taskCloseHandler } from './handlers.ts';
import { giveResults, leaveFor, promptHandler, RESULTS_LEAD } from './results.ts';
import { readThread } from './threads.ts';
import { reportResult } from './worker.ts';
import { git, servedAs } from '../../test/space-fixtures.ts';
import { putOldRecord, putRecord } from '../../test/task-fixtures.ts';

interface PromptOptions {
	prompt?: string;
	/** The conversation, which a /clear changes. */
	session?: string;
	cap?: number;
	/** What the Core's handler gives for the same prompt. */
	core?: HandlerResult;
	subagent?: boolean;
	/** The harness got the output. */
	delivered?: boolean;
}

/** A prompt in the session with `env`, as `kalfa setup hook` runs it: the Dispatcher, then, once the harness has the output, what `given` takes away. */
async function promptIn(cwd: string, env: NodeJS.ProcessEnv, host: AgentHost | undefined, { prompt = 'What is open?', session = 'c1', cap, core, subagent, delivered = true }: PromptOptions = {}) {
	const modules = registry({ name: 'core', handlers: { 'prompt.submit': () => core } }, { name: 'agents', handlers: { 'prompt.submit': promptHandler(() => host) } });
	const event = { harness: 'fake', cwd, name: 'prompt.submit', prompt, sessionId: session, subagent } as CoreEvent;
	const result = await dispatch(event, modules, { ...handlerContext(cwd, env), contextCap: cap });
	if (delivered) for (const given of result.given) given();
	return { context: result.context.join('\n\n'), notice: result.notice.join('\n'), block: result.block, stop: result.stop };
}

const startIn = async (cwd: string, env: NodeJS.ProcessEnv, host: AgentHost, source = 'startup') =>
	sessionStartHandler(() => host)({ harness: 'fake', cwd, name: 'session.start', source, sessionId: 'c2' } as never, handlerContext(cwd, env));

/** The main session of Agent infra with the id `id`. */
const mainOf = (base: NodeJS.ProcessEnv, id: string): NodeJS.ProcessEnv => ({ ...inSession(base, id), KALFA_AGENT: 'infra', KALFA_AGENT_ROLE: 'main' });

/** Leaves a result for session `id` of Agent infra. */
const leave = (env: NodeJS.ProcessEnv, id: string, text: string, at?: number) => leaveResult(env, { agent: 'infra', session: named(id), text }, at);

/** The prompts typed into the live session `id`, in order. */
const typedInto = (calls: readonly string[][], id: string) => calls.filter((c) => c[0] === 'prompt' && c[1] === id).map((c) => c[2]!);

const NOTHING = { context: '', notice: '', block: [], stop: [] };

const NEXT_PROMPT = 'its next prompt brings it';

/** The prompt that a kalfa from before 2026-12-30 had the host type for the result `id`. */
const queuedPrompt = (kind: string, id: string, said: string) => `kalfa ${kind} result ${id}: ${said}. Start the next step only where the user already approved it; otherwise ask. Then end the turn: the user did not start it, and waits while it runs.`;

test("a worker's result starts no turn in the session that started it: the host is told once that it waits, after it is kept, and the next prompt brings it once", async () => {
	for (const [doneWhen, verdict] of [['holds — merged as abc123', 'holds'], ['not met — the tests fail', 'not met']] as const) {
		const setup = ownMachine();
		const { closeIn, worker: own } = await ownClose(setup, setup.main, doneWhen);
		const { resultWaits } = setup.host;
		setup.host.resultWaits = (...args) => {
			assert.equal(waitingResults(setup.base).length, 1, 'the result is kept first');
			resultWaits(...args);
		};
		assert.match((await closeIn(own))?.context ?? '', /^the result of Task feat-own waits for session i1: its next prompt brings it$/m);
		assert.deepEqual(promptsOf(setup.calls), [], 'nothing is typed');
		assert.deepEqual(setup.told, [['infra', 'i1', `Task feat-own closed, Done when ${verdict}: Make my change`, 'local/proj']]);
		const [kept] = waitingResults(setup.base);
		assert.deepEqual([kept!.agent, kept!.session?.id], setup.told[0]!.slice(0, 2), 'under the same Agent and session');

		const first = await promptIn(setup.infra, setup.main, setup.host);
		assert.equal(
			first.context,
			[RESULTS_LEAD, '- Task feat-own closed by its worker: Make my change', `  Done when: ${doneWhen}`, `  Its record: kalfa planner task show --brief --task feat-own, in ${setup.repo.main}`].join('\n'),
			'the record is named in the main checkout, since the worktree can be gone',
		);
		assert.equal(first.notice, 'kalfa: requests: 1 result given with this prompt');
		assert.deepEqual(waitingResults(setup.base), []);
		assert.deepEqual(await promptIn(setup.infra, setup.main, setup.host), NOTHING, 'it comes once');
		assert.equal(setup.told.length, 1, 'the prompt that brings it tells nothing');
	}
	for (const said of [/Act on the prompt first\./, /check its proof once at most/, /tell the user of each in a few lines/, /Start a next step only where it has the user's yes already; otherwise ask\./]) assert.match(RESULTS_LEAD, said);
});

/** Puts booster's command line in the place of the fake host, with the same sessions; returns every command it gets but the lists. */
function overBooster({ host, sessions }: Pick<ReturnType<typeof ownMachine>, 'host' | 'sessions'>): string[][] {
	const runs: string[][] = [];
	const real = boosterAgentHost((args) => {
		if (args[0] === 'list') return JSON.stringify(sessions.map(({ id, dir, agent, role, shell }) => ({ id, dir, kind: shell ? 'shell' : 'claude', kalfaAgent: agent, kalfaRole: role })));
		runs.push(args);
		return '';
	});
	Object.assign(host, { ...real, folderOf: host.folderOf });
	return runs;
}

test('booster gets the result and then the close, and no prompt', async () => {
	const setup = ownMachine();
	const { closeIn, worker: own, id } = await ownClose(setup, setup.main, 'holds — merged');
	const runs = overBooster(setup);
	await closeIn(own);
	assert.deepEqual(runs, [
		['result', '-agent', 'infra', '-session', 'i1', '-repository', 'local/proj', 'Task feat-own closed, Done when holds: Make my change'],
		['close', '-idle', '-until-seen', '-finished', 'feat-own', id, 'merged'],
	]);
});

test('a prompt that an older kalfa queued brings its result once, and a late one starts no turn', async () => {
	for (const [kind, what] of [['worker', 'Task feat-own closed'], ['orchestrator', 'Task both-tools closed'], ['request', 'Request a-field to Agent tools is done']] as const) {
		const { base, infra } = machine();
		const { host } = fakeHost([{ id: 'i1', dir: infra, agent: 'infra', role: 'main' }]);
		const main = mainOf(base, 'i1');
		const typed = queuedPrompt(kind, leave(base, 'i1', what), `${what}, and so on`);
		assert.ok(isAgentPrompt(typed), 'the idle guard lets it pass');
		assert.deepEqual(await promptIn(infra, main, host, { prompt: typed, delivered: false }), NOTHING);
		assert.equal(waitingResults(base).length, 1, 'the hook ended before the harness had its output');
		assert.deepEqual(await promptIn(infra, main, host, { prompt: typed }), NOTHING, 'the prompt says it all, so it passes with nothing beside it');
		assert.deepEqual(waitingResults(base), []);
		assert.deepEqual(await promptIn(infra, main, host), NOTHING, "the user's next prompt does not bring it again");

		const late = queuedPrompt(kind, leave(base, 'i1', what), `${what}, and so on`);
		assert.match((await promptIn(infra, main, host)).context, new RegExp(`^- ${what}$`, 'm'));
		assert.deepEqual(await promptIn(infra, main, host, { prompt: late }), { ...NOTHING, stop: [`kalfa: ${what}: a prompt before this one brought the result already, so this one starts no second turn.`] }, 'stopped, not blocked: a blocked text comes back into the input and holds the prompts that wait');
		assert.deepEqual(await promptIn(infra, main, host), NOTHING, 'the session goes on as usual');
	}
	const { base, infra } = machine();
	assert.deepEqual(await promptIn(infra, mainOf(base, 'i1'), undefined, { prompt: 'kalfa worker result: Task x closed (Done when holds): y.' }), NOTHING, 'one that names no result, as an orchestrator gets it, is never late');
});

test('a late prompt leaves the other results, and a held one leaves its own', async () => {
	const { base, infra } = machine();
	const { host } = fakeHost([{ id: 'i1', dir: infra, agent: 'infra', role: 'main' }]);
	const main = mainOf(base, 'i1');
	const id = leave(base, 'i1', 'Task feat-own closed');
	assert.equal((await promptIn(infra, main, host, { prompt: queuedPrompt('worker', 'deadbeef', 'Task feat-late closed, and so on') })).stop.length, 1);
	const typed = queuedPrompt('worker', id, 'Task feat-own closed, and so on');
	assert.deepEqual((await promptIn(infra, main, host, { prompt: typed, core: { block: 'held' } })).block, ['held']);
	assert.deepEqual(waitingResults(base).map((r) => r.id), [id]);
});

test('a result for a session that has ended is told under its id, and the host finds the main session', async () => {
	// A session that has ended, or that another host runs: the host finds the Agent's main session itself.
	const ended = ownMachine();
	const { closeIn, worker: own } = await ownClose(ended, inSession(ended.base, 'i2'), 'holds — merged');
	end(ended.sessions, 'i2');
	end(ended.sessions, 'i1');
	await closeIn(own);
	assert.deepEqual(promptsOf(ended.calls), [], 'no session lives to get a prompt, and none is started for it');
	assert.deepEqual(ended.told.map((t) => t.slice(0, 2)), [['infra', 'i2']]);
	leaveFor({ asked: { host: 'herdr', id: 'p1' }, agent: 'infra', text: 'Task x closed', line: 'Task x closed' }, { sessions: [] }, ended.host, ended.base);
	assert.deepEqual(ended.told.at(-1), ['infra', undefined, 'Task x closed']);
});

test('a host that takes no notice fails no close and loses no result, and the close says so', async () => {
	const fails = (status: number, stderr: string) => Object.assign(new Error(`Command failed: booster …\n${stderr}`), { status, stderr });
	const cases: [Error, string][] = [
		[fails(2, 'booster: unknown command "x"\n\nUsage: booster [command] [arguments]\n'), "booster does not know the command 'result'"],
		[fails(1, '2026/12/13 11:49:39 no booster core is running (no listener on /run/booster.sock)\n'), 'booster result: no booster core is running (no listener on /run/booster.sock)'],
		[fails(1, '2026/12/13 11:49:39 invalid result: it has no text\n'), 'booster result: invalid result: it has no text'],
		[Object.assign(new Error('spawnSync booster ENOENT'), { code: 'ENOENT' }), 'booster result: spawnSync booster ENOENT'],
	];
	for (const [error, why] of cases) {
		const setup = ownMachine();
		const { closeIn, worker: own, id } = await ownClose(setup, setup.main, 'holds — merged');
		setup.host.resultWaits = boosterAgentHost(() => { throw error; }).resultWaits;
		assert.equal(
			(await closeIn(own))?.context,
			`the result of Task feat-own waits for session i1: its next prompt brings it; the user gets no notice of it (${why})\nDo the Cleanup of the Task in this turn, and start no new work. This worker session ends by itself, at the latest once the user has seen the result.`,
		);
		assert.deepEqual(setup.calls, [['retire', id, 'feat-own', 'merged']], 'the worker is done all the same');
		assert.match((await promptIn(setup.infra, setup.main, setup.host)).context, /^- Task feat-own closed/m);
	}
});

test('booster is told with its command result, the session only when there is one', () => {
	const runs: string[][] = [];
	const host = boosterAgentHost((args) => { runs.push(args); return ''; });
	host.resultWaits('infra', 'i1', 'Task x closed');
	host.resultWaits('infra', undefined, 'Task y closed');
	assert.deepEqual(runs, [['result', '-agent', 'infra', '-session', 'i1', 'Task x closed'], ['result', '-agent', 'infra', 'Task y closed']]);
});

test('booster is told of a result for a conversation with no Agent', () => {
	const calls: string[][] = [];
	boosterAgentHost((args) => (calls.push([...args]), '')).resultWaits(undefined, 'c1', 'Request r is answered');
	assert.deepEqual(calls, [['result', '-session', 'c1', 'Request r is answered']]);
});

/** booster as a command line that fails each close with one of the options `refused`; `runs` has every command it got. */
function refusing(refused: string[], status: number, stderr: string) {
	const runs: string[][] = [];
	const host = boosterAgentHost((args) => {
		runs.push(args);
		if (refused.some((option) => args.includes(option))) throw Object.assign(new Error(`Command failed: booster …\n${stderr}`), { status, stderr });
		return '';
	});
	return { host, runs };
}

test('a booster older than -finished ends the session of a Task that holds with the close it knows', async () => {
	const setup = ownMachine();
	const { closeIn, worker: own, id } = await ownClose(setup, setup.main, 'holds — merged');
	const { host, runs } = refusing(['-until-seen', '-finished'], 2, 'flag provided but not defined: -until-seen\nUsage of close:\n  -idle\n');
	Object.assign(setup.host, { retire: host.retire, closeFinished: host.closeFinished });
	assert.match((await closeIn(own))?.context ?? '', /This worker session ends by itself/);
	assert.deepEqual(runs, [['close', '-idle', '-until-seen', '-finished', 'feat-own', id, 'merged'], ['close', '-idle', '-finished', 'feat-own', id, 'merged'], ['close', '-idle', id]]);
});

test('a booster older than -repository gets the result without it; after any other failure there is no second call', async () => {
	const line = 'Task feat-own closed, Done when holds: Make my change';
	const [withKey, without] = [['result', '-agent', 'infra', '-session', 'i1', '-repository', 'local/proj', line], ['result', '-agent', 'infra', '-session', 'i1', line]];
	for (const [status, stderr, expected, said] of [
		[2, 'flag provided but not defined: -repository\nUsage of result:\n', [withKey, without], /its next prompt brings it$/m],
		[1, '2026/12/31 11:49:39 no booster core is running\n', [withKey], /its next prompt brings it; the user gets no notice of it \(booster result: no booster core is running\)$/m],
	] as const) {
		const setup = ownMachine();
		const { closeIn, worker: own } = await ownClose(setup, setup.main, 'holds — merged');
		const { host, runs } = refusing(['-repository'], status, stderr);
		setup.host.resultWaits = host.resultWaits;
		assert.match((await closeIn(own))?.context ?? '', said);
		assert.deepEqual(runs, expected);
	}
});

test('a close that booster refuses leaves the session open, and the line says why', async () => {
	for (const doneWhen of ['holds — merged', 'not met — the tests fail']) {
		const setup = ownMachine();
		const { closeIn, worker: own } = await ownClose(setup, setup.main, doneWhen);
		const { host, runs } = refusing(['-until-seen'], 1, '2026/12/14 11:49:39 no booster core is running\n');
		Object.assign(setup.host, { retire: host.retire, closeFinished: host.closeFinished });
		assert.match((await closeIn(own))?.context ?? '', /^this worker session stays open: booster close: no booster core is running$/m);
		assert.equal(runs.length, 1, 'the old close is only for a booster that does not know the new one');
	}
});

test("a finished session's line is the proof on one line, or the Task's goal where the close gave none", async () => {
	const cases: [string, string][] = [
		['holds — PR #12 merged as abc123,\n  seen in the\tinstalled build', 'PR #12 merged as abc123, seen in the installed build'],
		['Holds: --finished is sent', '--finished is sent'],
		['holds - доказ', 'доказ'],
		['holds', 'Make my change'],
		['holds — ', 'Make my change'],
		['holds — -', 'Make my change'],
		[`holds — ${'a'.repeat(400)}`, `${'a'.repeat(299)}…`],
	];
	for (const [doneWhen, line] of cases) {
		const setup = ownMachine();
		const { closeIn, worker: own, id } = await ownClose(setup, setup.main, doneWhen);
		await closeIn(own);
		assert.deepEqual(setup.calls.at(-1), ['retire', id, 'feat-own', line], doneWhen);
	}
});

test('two workers that close at the same moment leave two results, and the first prompt brings both', async () => {
	const setup = ownMachine();
	const closes: (() => unknown)[] = [];
	for (const [branch, task] of [['feat/one', 'feat-one'], ['feat/two', 'feat-two']] as const) {
		assert.equal((await worker(setup.infra, setup.main, ownArgs(branch), setup.host)).error, undefined);
		const record = readRecord(setup.repo.main, task, setup.base)!;
		putRecord(setup.repo.main, { ...record, header: { ...record.header, status: 'closed', closed: '2026-12-13' }, close: new Map([['Done when', 'holds — merged']]) }, setup.base);
		const env = { ...inSession(setup.base, setup.sessions.at(-1)!.id), KALFA_AGENT: 'infra', KALFA_AGENT_ROLE: 'worker' };
		const cwd = join(setup.repo.dir, 'proj.worktrees', task);
		closes.push(() => taskCloseHandler(() => setup.host)({ harness: 'fake', name: 'task.close', task, record: record.path, cwd } as never, handlerContext(cwd, env)));
	}
	await Promise.all(closes.map((close) => close()));
	const both = await promptIn(setup.infra, setup.main, setup.host);
	for (const task of ['feat-one', 'feat-two']) assert.match(both.context, new RegExp(`^- Task ${task} closed`, 'm'));
	assert.deepEqual([waitingResults(setup.base), promptsOf(setup.calls).filter((text) => !text.startsWith('kalfa worker: '))], [[], []]);

	// Also in the same millisecond, for the same session.
	leave(setup.base, 'i1', 'one', 5);
	leave(setup.base, 'i1', 'two', 5);
	assert.deepEqual(waitingResults(setup.base).map((r) => r.text).sort(), ['one', 'two']);
});

test('a /clear or a Reset loses no result: the session start tells the user of it and the next prompt brings it', async () => {
	const { base, infra } = machine();
	const { host } = fakeHost([{ id: 'i1', dir: infra, agent: 'infra', role: 'main' }]);
	const main = mainOf(base, 'i1');
	const now = Date.now();
	leave(base, 'i1', 'Task feat-own closed', now);
	leave(base, 'i1', 'Task feat-other closed', now + 1);
	const started = await startIn(infra, main, host, 'clear');
	assert.equal(started?.notice, 'kalfa: requests: 2 results of work that ended wait; the next prompt brings them');
	assert.doesNotMatch(started?.context ?? '', /feat-own/, 'a second /clear before the first prompt would lose what the start gave');
	const after = await promptIn(infra, main, host, { prompt: 'continue', session: 'c2' });
	assert.match(after.context, /^- Task feat-own closed\n- Task feat-other closed$/m);
	assert.equal((await startIn(infra, main, host, 'clear'))?.notice, undefined);
});

test('a result is taken away only when the session got it: a held prompt, a notification, a subagent and a lost output leave it', async () => {
	const { base, infra } = machine();
	const { host } = fakeHost([{ id: 'i1', dir: infra, agent: 'infra', role: 'main' }]);
	const main = mainOf(base, 'i1');
	leave(base, 'i1', 'Task feat-own closed');
	const held = await promptIn(infra, main, host, { core: { block: 'Not sent. This session was idle 2 h.' } });
	assert.deepEqual([held.context, held.block], ['', ['Not sent. This session was idle 2 h.']]);
	assert.equal((await promptIn(infra, main, host, { prompt: '<task-notification>\nA build ended.' })).context, '', 'nobody may be there to read the report');
	assert.equal((await promptIn(infra, main, host, { subagent: true })).context, '');
	assert.match((await promptIn(infra, main, host, { delivered: false })).context, /feat-own/);
	assert.match((await promptIn(infra, main, host)).context, /feat-own/, 'the hook ended before the harness had its output, so the result comes again');
	assert.equal((await promptIn(infra, main, host)).context, '');
});

test('when the session that started the work has ended, the result is for the Agent\'s main session, the one that lives or the next one', async () => {
	const setup = ownMachine();
	const noRole = inSession(setup.base, 'i2');
	const { closeIn, worker: own } = await ownClose(setup, noRole, 'holds — merged');
	// The session ends after the result was left for it.
	assert.match((await closeIn(own))?.context ?? '', /^the result of Task feat-own waits for session i2: its next prompt brings it$/m);
	assert.equal((await promptIn(setup.infra, setup.main, setup.host)).context, '', 'the main session leaves it while the other one lives');
	end(setup.sessions, 'i2');
	assert.equal((await promptIn(setup.infra, setup.main, undefined)).context, '', 'and while the host cannot say');
	const down: AgentHost = { ...setup.host, sessions: () => { throw new Error('the core is down'); } };
	assert.equal((await promptIn(setup.infra, setup.main, down)).context, '');
	assert.equal((await promptIn(setup.infra, { ...setup.main, KALFA_AGENT: 'tools' }, setup.host)).context, '', "another Agent's main session does not get it");
	assert.equal((await promptIn(setup.infra, inSession(setup.base, 'i3'), setup.host)).context, '', 'nor does a session with no role');
	assert.match((await promptIn(setup.infra, setup.main, setup.host)).context, /^- Task feat-own closed/m);

	// The session ended before the close, with a main session there, and with none.
	assert.match((await closeIn(own))?.context ?? '', /waits for session i1, the main session of Agent infra \(no agent lives in session i2\): its next prompt brings it$/m);
	end(setup.sessions, 'i1');
	assert.match((await closeIn(own))?.context ?? '', /waits for the next main session of Agent infra, since none lives now \(no agent lives in session i2\): its first prompt brings it\n.*This worker session ends by itself/);
	setup.sessions.push({ id: 'i9', dir: setup.infra, agent: 'infra', role: 'main' });
	assert.equal((await promptIn(setup.infra, mainOf(setup.base, 'i9'), setup.host)).context.match(/^- Task feat-own closed/gm)?.length, 2);
	assert.deepEqual([promptsOf(setup.calls), setup.told.map((told) => told.slice(0, 2))], [[], Array(3).fill(['infra', 'i2'])], 'a notice for each close, and no prompt');
});

test("a result for a shell goes to the Agent's main session; a host that cannot say who lives is no failure of the close", async () => {
	const shell = ownMachine();
	const first = await ownClose(shell, { ...shell.main, BOOSTER_SESSION_ID: 'sh', KALFA_AGENT_ROLE: undefined }, 'holds — merged');
	assert.match((await first.closeIn(first.worker))?.context ?? '', /waits for session i1, the main session of Agent infra \(no agent lives in session sh\)/);
	assert.match((await promptIn(shell.infra, shell.main, shell.host)).context, /^- Task feat-own closed/m);

	const down = ownMachine();
	const second = await ownClose(down, down.main, 'not met — the core is down');
	const sessions = down.host.sessions;
	down.host.sessions = () => { throw new Error('the core is down'); };
	assert.match((await second.closeIn(second.worker))?.context ?? '', /^the result of Task feat-own waits for session i1, or a main session of Agent infra once that one has ended: its next prompt brings it \(the core is down\)$/m);
	assert.equal(down.told.length, 1);
	down.host.resultWaits = down.host.sessions;
	assert.match((await second.closeIn(second.worker))?.context ?? '', /its next prompt brings it \(the core is down\); the user gets no notice of it$/m, 'the reason stands there once');
	down.host.sessions = sessions;
	assert.match((await promptIn(down.infra, down.main, down.host)).context, /Done when: not met — the core is down/);
});

test('the result for a session with no role waits also in a folder that no Agent owns, where the host named the Agent', async () => {
	const setup = ownMachine();
	const free = gitRepo({ 'kalfa.yaml': 'schema: 1\nmodules: []\n' });
	setup.sessions.push({ id: 'f1', dir: free, agent: 'infra' });
	const env = { ...inSession(setup.base, 'f1'), KALFA_AGENT: 'infra' };
	const started = await worker(free, env, ownArgs(), setup.host);
	assert.match(started.out, /^Its result waits here until the user's next prompt brings it: do not wait in this turn\.$/m);
	const record = readRecord(setup.repo.main, 'feat-own', setup.base)!;
	putRecord(setup.worktree, { ...record, header: { ...record.header, status: 'closed', closed: '2026-12-13' }, close: new Map([['Done when', 'holds — merged']]) }, setup.base);
	setup.calls.length = 0;
	const own = { ...inSession(setup.base, setup.sessions.at(-1)!.id), KALFA_AGENT: 'infra', KALFA_AGENT_ROLE: 'worker' };
	const result = await taskCloseHandler(() => setup.host)({ harness: 'fake', name: 'task.close', task: 'feat-own', record: record.path, cwd: setup.worktree } as never, handlerContext(setup.worktree, own));
	assert.match(result?.context ?? '', /^the result of Task feat-own waits for session f1: its next prompt brings it$/m);
	assert.deepEqual([promptsOf(setup.calls), setup.told.map((told) => told.slice(0, 2))], [[], [['infra', 'f1']]]);
	assert.match((await promptIn(free, env, setup.host)).context, /^- Task feat-own closed/m);

	const nobody = inSession(setup.base, 'f2');
	assert.match((await worker(free, nobody, ownArgs('feat/two'), setup.host)).error ?? '', /this session has no Agent/, 'with no Agent it starts no work');
	assert.match((await request(free, nobody, ['new', '--to', 'tools', '--summary', 'A field'], 'x', setup.host)).error ?? '', /this session has no Agent/, 'and sends no request');
});

test('the user talks to a main session and to one of an Agent with no role, to a conversation, and to no other', () => {
	const { base, infra } = machine();
	const free = gitRepo({});
	const cases: [Parameters<typeof isOperatorHostSession>[0], boolean][] = [
		[{ id: 'a', dir: infra, agent: 'infra', role: 'main' }, true],
		[{ id: 'b', dir: infra }, true],
		[{ id: 'c', dir: free, agent: 'infra', role: 'main' }, true],
		[{ id: 'd', dir: free, agent: 'infra' }, true],
		[{ id: 'e', dir: free }, false],
		[{ id: 'f', dir: infra, agent: 'infra', role: 'request' }, false],
		[{ id: 'k', dir: free, role: 'conversation' }, true],
		[{ id: 'g', dir: infra, agent: 'infra', role: 'worker' }, false],
		[{ id: 'h', dir: infra, shell: true }, false],
	];
	for (const [session, expected] of cases) assert.equal(isOperatorHostSession(session, base), expected, JSON.stringify(session));
});

test("several results share the room the others leave of the harness's cap; what does not fit comes with the next prompt", async () => {
	const { base, infra } = machine();
	const { host } = fakeHost([{ id: 'i1', dir: infra, agent: 'infra', role: 'main' }]);
	const main = mainOf(base, 'i1');
	for (let n = 1; n <= 20; n++) leave(base, 'i1', `Task feat-${n} closed ${'x'.repeat(700)}`, Date.now() + n);
	const core = { context: 'h'.repeat(6000) };
	const seen: string[] = [];
	let prompts = 0;
	while (waitingResults(base).length) {
		const left = waitingResults(base).length;
		const { context, notice } = await promptIn(infra, main, host, { cap: 10_000, ...(prompts++ === 0 && { core }) });
		assert.ok(context.length <= 10_000, `${context.length} characters`);
		const given = [...context.matchAll(/^- Task (feat-\d+) /gm)].map((m) => m[1]!);
		assert.ok(given.length > 0 && given.length === left - waitingResults(base).length, 'only what was given is taken away');
		if (given.length < left) {
			assert.match(context, /^\d+ results? more waits?; the next prompt brings (it|them)\.$/m);
			assert.match(notice, /given with this prompt; \d+ results? more/);
		}
		seen.push(...given);
	}
	assert.deepEqual(seen, Array.from({ length: 20 }, (_, i) => `feat-${i + 1}`), 'each once, the oldest first');
	assert.equal(prompts, 3);

	leave(base, 'i1', 'Task feat-late closed');
	const full = await promptIn(infra, main, host, { cap: 10_000, core: { context: 'h'.repeat(9_900) } });
	assert.doesNotMatch(full.context, /feat-late/);
	assert.equal(full.notice, 'kalfa: requests: 1 result waits; the next prompt brings it. This one has no room for it.');
	assert.match((await promptIn(infra, main, host, { cap: 10_000 })).context, /feat-late/);
	assert.equal(giveResults([], 0, base).context, undefined);
});

test("a long goal is cut in a result, so one worker's page of a goal does not fill the cap", async () => {
	const setup = ownMachine();
	const args = ownArgs().map((arg) => (arg === 'Make' ? `Make ${'a very long goal '.repeat(300)}` : arg));
	assert.equal((await worker(setup.infra, setup.main, args, setup.host)).error, undefined);
	const record = readRecord(setup.repo.main, 'feat-own', setup.base)!;
	putRecord(setup.worktree, { ...record, header: { ...record.header, status: 'closed', closed: '2026-12-13' }, close: new Map([['Done when', `holds — ${'proof '.repeat(300)}`]]) }, setup.base);
	const own = { ...inSession(setup.base, 'new3'), KALFA_AGENT: 'infra', KALFA_AGENT_ROLE: 'worker' };
	await taskCloseHandler(() => setup.host)({ harness: 'fake', name: 'task.close', task: 'feat-own', record: record.path, cwd: setup.worktree } as never, handlerContext(setup.worktree, own));
	const [result] = waitingResults(setup.base);
	assert.ok(result!.text.length < 1000, `${result!.text.length} characters`);
	assert.match(result!.text, /…\n {2}Done when: holds — proof .*…\n {2}Its record: /);
	const line = setup.told[0]![2]!;
	assert.match(line, /^Task feat-own closed, Done when holds: Make a very long goal .*…$/);
	assert.ok(line.length < 300, `${line.length} characters: booster cuts at 300`);
});


interface Ending {
	/** The host's notice of it. */
	line: string;
	/** The project key that the host gets with it, for a Task. */
	repository?: string;
	/** What the user's prompt brings. */
	background: string[];
	/** Starts the work from the session with `starter` and returns what ends it, by default in the session that ends such work; that returns what it says of the result. */
	begin(setup: ReturnType<typeof ownMachine>, starter: NodeJS.ProcessEnv): Promise<(by?: NodeJS.ProcessEnv) => Promise<string>>;
}

/** The two results besides a worker's, each of work that a session of Agent infra started. */
const ENDINGS: Record<string, (setup: ReturnType<typeof ownMachine>) => Ending> = {
	'the end of a request': () => ({
		line: 'Request a-field to Agent tools is done, its answer checked: A field',
		background: ['- Request a-field of this Agent to Agent tools is done, its answer checked: A field', '  The thread: kalfa agents request show a-field'],
		async begin({ base, infra, tools, host }, starter) {
			const receiver = { ...inSession(base, 't1'), KALFA_AGENT: 'tools', KALFA_AGENT_ROLE: 'request' };
			for (const [cwd, env, args] of [[infra, starter, ['new', '--to', 'tools', '--summary', 'A field']], [tools, receiver, ['take', 'a-field']], [tools, receiver, ['answer', 'a-field']]] as const)
				assert.equal((await request(cwd, env, [...args], args[0] === 'take' ? '' : 'Merged as abc123.', host)).error, undefined);
			return async (by = { ...inSession(base, 'q1'), KALFA_AGENT: 'infra', KALFA_AGENT_ROLE: 'request' }) => (await request(infra, by, ['done', 'a-field'], '', host)).out;
		},
	}),
	"an orchestrator's result": ({ repo }) => ({
		line: 'Task both-tools closed, Done when holds: Change both tools',
		repository: 'local/proj',
		background: ['- Task both-tools closed by its orchestrator: Change both tools', '  Done when: holds — tested together', `  Its record: kalfa planner task show --brief --task both-tools, in ${repo.main}`],
		async begin({ base, infra, host, sessions }, starter) {
			assert.equal((await orchestrator(infra, starter, ['--name', 'both-tools', 'Change', 'both tools', '--done-when', 'they work together'], host)).error, undefined);
			const own = { ...inSession(base, sessions.at(-1)!.id), KALFA_AGENT: 'infra', KALFA_AGENT_ROLE: 'orchestrator' };
			const record = readRecord(repo.main, 'both-tools', base)!;
			putRecord(repo.main, { ...record, header: { ...record.header, status: 'closed', closed: '2026-12-13' }, close: new Map([['Done when', 'holds — tested together']]) }, base);
			const event = { harness: 'fake', name: 'task.close', task: 'both-tools', record: record.path, cwd: repo.main } as never;
			return async (by = own) => (await taskCloseHandler(() => host)(event, handlerContext(repo.main, by)))?.context ?? '';
		},
	}),
};

const NO_ORIGIN = 'local/proj';

for (const [key, place] of [
	['github.com/o/infra', (repo) => servedAs(repo, 'o/infra')],
	[NO_ORIGIN, (repo) => git(repo.main, 'remote', 'remove', 'origin')],
] as [string, (repo: ReturnType<typeof ownMachine>['repo']) => void][]) {
	test(`booster gets the project key ${key} with the Task of a worker in a worktree and with that of an orchestrator`, async () => {
		const byWorker = ownMachine();
		place(byWorker.repo);
		const { closeIn, worker: own } = await ownClose(byWorker, byWorker.main, 'holds — merged');
		if (key === NO_ORIGIN) assert.equal(projectKey(byWorker.worktree), 'local/feat-own', 'the folder of the worktree has a key of its own');
		const ofWorker = overBooster(byWorker);
		await closeIn(own);
		assert.deepEqual(ofWorker[0], ['result', '-agent', 'infra', '-session', 'i1', '-repository', key, 'Task feat-own closed, Done when holds: Make my change']);

		const byOrchestrator = ownMachine();
		place(byOrchestrator.repo);
		const finish = await ENDINGS["an orchestrator's result"]!(byOrchestrator).begin(byOrchestrator, byOrchestrator.main);
		const ofOrchestrator = overBooster(byOrchestrator);
		await finish();
		assert.deepEqual(ofOrchestrator[0], ['result', '-agent', 'infra', '-session', 'i1', '-repository', key, 'Task both-tools closed, Done when holds: Change both tools']);
	});
}

test('booster gets no repository with the end of a request', async () => {
	const setup = ownMachine();
	const finish = await ENDINGS['the end of a request']!(setup).begin(setup, setup.main);
	const runs = overBooster(setup);
	await finish();
	assert.deepEqual(runs.filter(([command]) => command === 'result'), [['result', '-agent', 'infra', '-session', 'i1', 'Request a-field to Agent tools is done, its answer checked: A field']]);
});

test('a Task whose repository gives no project key is reported without one', () => {
	const setup = ownMachine();
	git(setup.repo.main, 'remote', 'set-url', 'origin', 'ssh://git@[::1]/o/infra.git');
	putOldRecord(setup.repo.main, { id: 'old', header: { schema: 1, goal: 'Look', 'done-when': 'it is seen', status: 'closed', started: '2026-12-31', closed: '2026-12-31', starter: named('i1') }, sections: [], close: new Map([['Done when', 'holds — seen']]) });
	const record = readRecord(setup.repo.main, 'old', setup.base)!;
	assert.equal(reportResult(record, named('i1'), 'infra', setup.repo.main, setup.host, setup.base)?.reached, true);
	assert.deepEqual(setup.told, [['infra', 'i1', 'Task old closed, Done when holds: Look']]);
});

for (const [name, endingOf] of Object.entries(ENDINGS)) {
	/** The work of `starter` (the main session i1 by default), up to its end. */
	const begun = async (starterOf = (setup: ReturnType<typeof ownMachine>): NodeJS.ProcessEnv => setup.main) => {
		const setup = ownMachine();
		const ending = endingOf(setup);
		const finish = await ending.begin(setup, starterOf(setup));
		setup.calls.length = 0;
		return { ...setup, ending, finish };
	};

	test(`${name} starts no turn in the live session that started the work: the host is told, and the next prompt brings it once`, async () => {
		for (const [id, starterOf] of [['i1', undefined], ['i2', ({ base }: { base: NodeJS.ProcessEnv }) => inSession(base, 'i2')]] as const) {
			const { base, infra, main, host, calls, told, ending, finish } = await begun(starterOf);
			assert.ok((await finish()).includes(` waits for session ${id}: ${NEXT_PROMPT}`));
			assert.deepEqual(typedInto(calls, id), []);
			assert.deepEqual(told, [['infra', id, ending.line, ...(ending.repository ? [ending.repository] : [])]]);
			const env = id === 'i1' ? main : inSession(base, id);
			assert.equal((await promptIn(infra, env, host)).context, [RESULTS_LEAD, ...ending.background].join('\n'));
			assert.deepEqual(waitingResults(base), []);
			assert.deepEqual(await promptIn(infra, env, host), NOTHING);
		}
	});

	test(`${name} with no live session waits for the Agent's next main session, and the host is told`, async () => {
		const { base, infra, host, calls, sessions, told, ending, finish } = await begun();
		end(sessions, 'i1');
		assert.match(await finish(), / waits for the next main session of Agent infra, since none lives now \(no agent lives in session i1\): its first prompt brings it$/m);
		assert.deepEqual(promptsOf(calls), [], 'no session is started for it, and i2 with no role is not the main session');
		assert.deepEqual(told, [['infra', 'i1', ending.line, ...(ending.repository ? [ending.repository] : [])]]);
		sessions.push({ id: 'i9', dir: infra, agent: 'infra', role: 'main' });
		assert.equal((await promptIn(infra, mainOf(base, 'i9'), host)).context, [RESULTS_LEAD, ...ending.background].join('\n'));
		assert.deepEqual(waitingResults(base), []);
	});

	test(`${name} is nothing to tell the session that ended the work itself, also when it stands in for the one that started it`, async () => {
		const own = await begun();
		assert.doesNotMatch(await own.finish(own.main), /waits for/);
		const standsIn = await begun(({ base }) => inSession(base, 'i2'));
		end(standsIn.sessions, 'i2');
		assert.doesNotMatch(await standsIn.finish(standsIn.main), /waits for/);
		for (const { base, calls, told } of [own, standsIn]) assert.deepEqual([promptsOf(calls), told, waitingResults(base)], [[], [], []]);
	});
}

test('a request of a main session goes on without it: a request session answers and checks, and only the end comes to the main session', async () => {
	for (const role of ['main', undefined] as const) {
		const { base, app, infra } = machine();
		const { host, calls, sessions, told } = fakeHost([{ id: 'w1', dir: app, agent: role && 'work', role }], { 'github.com/o/infra': infra, 'github.com/o/app': app });
		const asker: NodeJS.ProcessEnv = role ? { ...inSession(base, 'w1'), KALFA_AGENT: 'work', KALFA_AGENT_ROLE: role } : inSession(base, 'w1');
		const asked = await request(app, asker, ['new', '--to', 'infra', '--summary', 'A database'], 'Please.', host);
		assert.match(asked.out, /^Do not wait in this turn: a request session of Agent work answers its questions and checks the answer, and the end of the thread waits here until the user's next prompt brings it\.$/m);
		const receiver = { ...inSession(base, 'new1'), KALFA_AGENT: 'infra', KALFA_AGENT_ROLE: 'request' };
		await request(infra, receiver, ['take', 'a-database'], '', host);
		calls.length = 0;

		const question = await request(infra, receiver, ['ask', 'a-database'], 'Which region?', host);
		assert.match(question.out, /started request session new2 of Agent work for the thread, with the nudge/);
		assert.deepEqual(calls.shift()?.slice(0, 4), ['start', app, 'work', 'request']);
		const ownSide = { ...inSession(base, 'new2'), KALFA_AGENT: 'work', KALFA_AGENT_ROLE: 'request' };
		await request(app, ownSide, ['reply', 'a-database'], 'Falkenstein.', host);
		assert.equal(calls.shift()?.[1], 'new1', 'a request session gets its prompts as before');
		await request(infra, receiver, ['answer', 'a-database'], 'Done: abc123.', host);
		assert.deepEqual(calls.shift()?.slice(0, 2), ['prompt', 'new2'], 'the answer goes to the request session of the asking side');
		assert.deepEqual(waitingResults(base), [], 'a question and an answer are not for the main session');
		assert.deepEqual(told, []);

		const done = await request(app, ownSide, ['done', 'a-database'], '', host);
		assert.match(done.out, /^the end of 'a-database' waits for session w1: its next prompt brings it$/m);
		assert.deepEqual(calls.map((c) => c.slice(0, 2)), [['retire', 'new2'], ['retire', 'new1']]);
		assert.deepEqual(told, [['work', 'w1', 'Request a-database to Agent infra is done, its answer checked: A database']]);
		assert.equal(
			(await promptIn(app, asker, host)).context,
			[RESULTS_LEAD, '- Request a-database of this Agent to Agent infra is done, its answer checked: A database', '  The thread: kalfa agents request show a-database'].join('\n'),
		);
		assert.equal((await promptIn(app, asker, host)).context, '');
		assert.ok(sessions.some((s) => s.id === 'w1'));
	}
});

test("a drop comes to the Agent's main session when the asking one has ended, with its reason; the session that ends a thread is told nothing", async () => {
	const { base, app, infra } = machine();
	const { host, calls, sessions, told } = fakeHost([{ id: 'w1', dir: app }], { 'github.com/o/infra': infra, 'github.com/o/app': app });
	const asker = inSession(base, 'w1');
	for (const summary of ['First', 'Second', 'Third']) await request(app, asker, ['new', '--to', 'infra', '--summary', summary], 'Please.', host);
	const own = await request(app, asker, ['drop', 'first', 'not needed'], '', host);
	assert.doesNotMatch(own.out, /waits for/, 'it dropped the thread itself');
	end(sessions, 'w1');
	sessions.push({ id: 'w2', dir: app, agent: 'work', role: 'main' });
	const main: NodeJS.ProcessEnv = { ...inSession(base, 'w2'), KALFA_AGENT: 'work', KALFA_AGENT_ROLE: 'main' };
	assert.doesNotMatch((await request(app, main, ['drop', 'second', 'not needed'], '', host)).out, /the end of/, 'the main session that stands in for the asking one dropped it');

	assert.deepEqual(told, []);

	calls.length = 0;
	const dropped = await request(infra, inSession(base, 'new3'), ['drop', 'third', 'not ours'], '', host);
	assert.match(dropped.out, /^the end of 'third' waits for session w2, the main session of Agent work \(no agent lives in session w1\): its next prompt brings it$/m);
	assert.deepEqual(typedInto(calls, 'w2'), []);
	assert.ok(!calls.some((c) => c[0] === 'start'), 'no session is started to read of a drop');
	assert.deepEqual(told, [['work', 'w1', 'Request third to Agent infra was dropped by Agent infra: Third']]);
	assert.match((await promptIn(app, main, host)).context, /^- Request third of this Agent to Agent infra was dropped by Agent infra: Third$/m);
	assert.deepEqual(waitingResults(base), []);
});

test('a thread the main session took for the user goes on in a request session, also after a worker, and a drop tells the main session to stop its work', async () => {
	const { base, app, infra } = machine();
	const repo = ownMachine().repo;
	const { host, calls, sessions, told } = fakeHost([{ id: 'i1', dir: infra, agent: 'infra', role: 'main' }], { 'github.com/o/infra': repo.main });
	const asker = lookingWorker(base, app, 'w1', 'work');
	sessions.push({ id: 'w1', dir: app, agent: 'work', role: 'worker' });
	await request(app, asker, ['new', '--to', 'infra', '--summary', 'By hand'], 'Please.', host);
	end(sessions, readThread([memoryHome(base)], 'by-hand').sessions!.receiver!.id);
	const main = mainOf(base, 'i1');
	await request(infra, main, ['take', 'by-hand'], '', host);
	const given = await request(infra, main, ['worker', 'by-hand', '--branch', 'feat/own', 'Make it', '--done-when', 'it is merged'], '', host);
	assert.match(given.out, /^Its Task close writes the result in the thread, and a request session checks it and answers: do not wait in this turn\.$/m);
	const record = readRecord(repo.main, 'feat-own', base)!;
	putRecord(repo.main, { ...record, header: { ...record.header, status: 'closed', closed: '2026-12-13' }, close: new Map([['Done when', 'holds — merged']]) }, base);
	const cwd = join(repo.dir, 'proj.worktrees', 'feat-own');
	const own = { ...inSession(base, sessions.at(-1)!.id), KALFA_AGENT: 'infra', KALFA_AGENT_ROLE: 'worker' };
	calls.length = 0;
	const closed = await taskCloseHandler(() => host)({ harness: 'fake', name: 'task.close', task: 'feat-own', record: record.path, cwd } as never, handlerContext(cwd, own));
	assert.match(closed?.context ?? '', /started request session new\d+ of Agent infra for the thread, with the nudge/);
	assert.ok(!calls.some((c) => c[1] === 'i1'), 'the close starts no turn in the main session');
	assert.deepEqual(told, [], 'the request session was told, so the user has nothing to read yet');

	const dropped = await request(app, asker, ['drop', 'by-hand', 'not needed'], '', host);
	assert.match(dropped.out, /^the end of 'by-hand' waits for session i1: its next prompt brings it$/m);
	assert.deepEqual(typedInto(calls, 'i1'), []);
	assert.deepEqual(told, [['infra', 'i1', 'Request by-hand from Agent work was dropped by Agent work, so its work stops: By hand']]);
	assert.match((await promptIn(infra, main, host)).context, /^- Request by-hand from Agent work, which this session took, was dropped by Agent work, so its work stops: By hand$/m);
});

test('a broken result counts as none, half a file is never seen, and one nobody read for a month is removed', () => {
	const { base } = machine();
	const day = 86_400_000;
	const aged = (text: string, days: number) => {
		leave(base, 'i1', text);
		const at = new Date(Date.now() - days * day);
		utimesSync(waitingResults(base).find((r) => r.text === text)!.path, at, at);
	};
	aged('forgotten', 31);
	aged('kept', 29);
	assert.deepEqual(waitingResults(base).map((r) => r.text), ['kept']);
	const dir = resultsDir(base);
	writeFileSync(join(dir, 'infra.booster-i1.1-x.json'), 'not json');
	writeFileSync(join(dir, '.half'), '{"agent":');
	assert.deepEqual(waitingResults(base).map((r) => r.text), ['kept']);
});
