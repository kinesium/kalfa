// A session whose work is over: what each kind of session host is told of it, and
// what kalfa does with such a session while it still lives.
import assert from 'node:assert/strict';
import { mkdirSync, renameSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { contractHost } from '../../src/contract/host.ts';
import { type AgentHost, boosterAgentHost, type HostAgentSession } from '../../src/core/agent-host.ts';
import { KalfaError } from '../../src/core/errors.ts';
import { readLine, writeLine } from '../../src/core/line-of-work.ts';
import { memoryHome } from '../../src/core/memory/homes.ts';
import { readRecord } from '../../src/core/task-store.ts';
import { waitingResults } from '../../src/core/waiting-results.ts';
import { agentEnv, cli, end, handlerContext, inSession, loseLines, named, orchestrator, ownArgs, ownMachine, request, worker } from '../../test/request-fixtures.ts';
import { git } from '../../test/space-fixtures.ts';
import { putRecord } from '../../test/task-fixtures.ts';
import { taskCloseHandler } from './handlers.ts';
import { resultsHere } from './results.ts';
import { readThread } from './threads.ts';
import { isFinished, isWorkOver } from './work-over.ts';

type Setup = ReturnType<typeof ownMachine>;

/** What a host was asked beside its list, and whether a result was kept by then. */
interface Asked {
	what: unknown[];
	kept: number;
}

interface Kind {
	name: string;
	/** The host by its real translation, over the sessions of `setup`; `asked` gets what it is asked. */
	host(setup: Setup, asked: Asked[]): AgentHost;
	/** The environment of its session `id`. */
	env(setup: Setup, id: string): NodeJS.ProcessEnv;
	/** What says that the work is over, and what an older host is asked in its place. */
	task(id: string, text: string): unknown[];
	finished(id: string, text: string): unknown[];
	request(id: string, thread: string): unknown[];
	close(id: string): unknown[];
	/** It knows the new form. */
	knows: boolean;
}

const startIn = ({ sessions }: Setup, dir: string, agent: string, role: HostAgentSession['role']): string => {
	const id = `new${sessions.length}`;
	sessions.push({ id, dir, agent, role });
	return id;
};

const booster = (knows: boolean): Kind => ({
	name: knows ? 'booster' : 'a booster from before -until-seen',
	knows,
	host: (setup, asked) => ({
		...boosterAgentHost((args) => {
			const [command] = args;
			if (command === 'list') return JSON.stringify(setup.sessions.map(({ id, dir, agent, role, shell, ended }) => ({ id, dir, kind: shell ? 'shell' : 'claude', kalfaAgent: agent, kalfaRole: role, stopped: ended })));
			asked.push({ what: args, kept: waitingResults(setup.base).length });
			if (!knows && args.includes('-until-seen')) throw Object.assign(new Error('Command failed'), { status: 2, stderr: 'flag provided but not defined: -until-seen\n' });
			return command === 'new' ? startIn(setup, args[4]!, args[6]!, args[8] as HostAgentSession['role']) : '';
		}),
		folderOf: setup.host.folderOf,
	}),
	env: ({ base }, id) => inSession(base, id),
	task: (id, text) => ['close', '-idle', '-until-seen', '-finished', 'feat-own', id, text],
	finished: (id, text) => ['close', '-idle', '-finished', 'feat-own', id, text],
	request: (id, thread) => ['close', '-idle', '-until-seen', '-request', thread, id],
	close: (id) => ['close', '-idle', id],
});

const contract = (knows: boolean, isLate = false): Kind => ({
	name: knows ? 'a host of the contract' : 'a host of the contract that has no retire',
	knows,
	host: (setup, asked) => ({
		...contractHost(
			'lagoon',
			(verb, document) => {
				if (verb === 'sessions') return JSON.stringify({ sessions: setup.sessions.map(({ id, dir, agent, role, shell, ended }) => ({ id, cwd: dir, agent, role, kind: shell ? 'shell' : 'agent', ended })) });
				asked.push({ what: [verb, document], kept: waitingResults(setup.base).length });
				if (!knows && verb === 'retire') return JSON.stringify({ error: 'no verb retire' });
				if (isLate && verb === 'retire') throw new KalfaError('lagoon retire: spawnSync lagoon ETIMEDOUT');
				if (verb !== 'start') return JSON.stringify(verb === 'prompt' ? { taken: true } : {});
				const { cwd, env } = document as { cwd: string; env: Record<string, string> };
				return JSON.stringify({ id: startIn(setup, cwd, env.KALFA_AGENT!, env.KALFA_AGENT_ROLE as HostAgentSession['role']) });
			},
			setup.base,
		),
		folderOf: setup.host.folderOf,
	}),
	env: ({ base }, id) => ({ ...base, KALFA_HOST: '/opt/lagoon', KALFA_SESSION: id }),
	task: (id, result) => ['retire', { id, task: 'feat-own', result }],
	finished: (id, result) => ['close', { id, task: 'feat-own', result }],
	request: (id, thread) => ['retire', { id, request: thread }],
	close: (id) => ['close', { id }],
});

const KINDS = [booster(true), booster(false), contract(true), contract(false)];

const asAgent = (env: NodeJS.ProcessEnv, role: string, agent = 'infra'): NodeJS.ProcessEnv => ({ ...env, KALFA_AGENT: agent, KALFA_AGENT_ROLE: role });

/** Closes the Task `task` in its record, with this answer to its finish line. */
function closeRecord({ repo, base }: Setup, task: string, doneWhen?: string): string {
	const record = readRecord(repo.main, task, base)!;
	putRecord(repo.main, { ...record, header: { ...record.header, status: 'closed', closed: '2026-12-30' }, close: new Map(doneWhen ? [['Done when', doneWhen]] : []) }, base);
	return record.path;
}

function openRecord({ repo, base }: Setup, task: string): void {
	const { closed: _, ...header } = readRecord(repo.main, task, base)!.header;
	putRecord(repo.main, { ...readRecord(repo.main, task, base)!, header: { ...header, status: 'open' }, close: undefined }, base);
}

const isEnd = ({ what: [command] }: Asked): boolean => command === 'close' || command === 'retire';

const CLOSES = [
	['a Task that holds', 'holds — merged', 'merged', true],
	['a Task that is not met', 'not met — the API is missing', 'Done when not met: the API is missing', false],
	['a Task with no answer', undefined, 'Done when not answered: Make my change', false],
] as const;

for (const kind of KINDS) {
	test(`${kind.name} hears that the work is over, after the result is left: ${CLOSES.map(([name]) => name).join(', ')}`, async () => {
		for (const [name, doneWhen, text, holds] of CLOSES) {
			const setup = ownMachine();
			const asked: Asked[] = [];
			const host = kind.host(setup, asked);
			assert.equal((await worker(setup.infra, asAgent(kind.env(setup, 'i1'), 'main'), ownArgs(), host)).error, undefined);
			const id = setup.sessions.at(-1)!.id;
			const record = closeRecord(setup, 'feat-own', doneWhen);
			asked.length = 0;
			const env = asAgent(kind.env(setup, id), 'worker');
			const said = await taskCloseHandler(() => host)({ name: 'task.close', task: 'feat-own', record, session: 's', cwd: setup.worktree } as never, handlerContext(setup.worktree, env));

			const old = holds ? [kind.finished(id, text)] : [];
			assert.deepEqual(asked.filter(isEnd).map(({ what }) => what), [kind.task(id, text), ...(kind.knows ? [] : old)], name);
			assert.equal(asked.findIndex(isEnd), 1, 'the word that the result waits comes first');
			assert.ok(asked.every(({ kept }) => kept === 1), 'and the result is kept before both');
			const ends = /Do the Cleanup of the Task in this turn, and start no new work\. This worker session ends by itself, at the latest once the user has seen the result\.$/;
			if (kind.knows || holds) assert.match(said?.context ?? '', ends, name);
			else assert.doesNotMatch(said?.context ?? '', /ends by itself|stays open/, 'it stays open there, as before');
		}
	});

	test(`${kind.name} hears that a request is over, when it is done and when it is dropped`, async () => {
		for (const verb of ['done', 'drop'] as const) {
			const setup = ownMachine();
			const { app, infra, base } = setup;
			setup.sessions.push({ id: 'w1', dir: app, agent: 'work', role: 'main' });
			const asked: Asked[] = [];
			const host = kind.host(setup, asked);
			const asker = asAgent(kind.env(setup, 'w1'), 'main', 'work');
			assert.equal((await request(app, asker, ['new', '--to', 'infra', '--summary', 'A field'], 'Please.', host)).error, undefined);
			const id = readThread([memoryHome(base)], 'a-field').sessions!.receiver!.id;
			const receiver = asAgent(kind.env(setup, id), 'request');
			await request(infra, receiver, ['take', 'a-field'], '', host);
			if (verb === 'done') await request(infra, receiver, ['answer', 'a-field'], 'Done: abc123.', host);
			asked.length = 0;
			// The user ends it outside the session that asked, so its end is left for that one.
			const other = asAgent(kind.env(setup, 'w2'), 'request', 'work');
			const said = await request(app, other, verb === 'done' ? ['done', 'a-field'] : ['drop', 'a-field', 'not needed'], '', host);
			assert.equal(said.error, undefined);
			const ends = asked.filter(({ what }) => isEnd({ what, kept: 0 }) && JSON.stringify(what).includes(`"${id}"`));
			assert.deepEqual(ends.map(({ what }) => what), [kind.request(id, 'a-field'), ...(kind.knows ? [] : [kind.close(id)])], verb);
			assert.ok(ends.every(({ kept }) => kept === 1), 'the end of the thread is left first');
			assert.match(said.out, new RegExp(`^request session ${id} ends by itself, at the latest once the user has seen how the request ended$`, 'm'));
		}
	});
}

test('a host that gives no answer to retire gets no close after it, and each session of a request is still told', async () => {
	const kind = contract(true, true);
	const setup = ownMachine();
	const { app, infra, base, sessions } = setup;
	const asked: Asked[] = [];
	const known = kind.host(setup, asked);
	const host: AgentHost = { ...known, folderOf: (key) => (key === 'github.com/o/app' ? app : known.folderOf(key)) };
	const ends = () => asked.filter(isEnd).map(({ what }) => what);

	assert.equal((await worker(infra, asAgent(kind.env(setup, 'i1'), 'main'), ownArgs(), host)).error, undefined);
	const own = sessions.at(-1)!.id;
	const record = closeRecord(setup, 'feat-own', 'holds — merged');
	const said = await taskCloseHandler(() => host)({ name: 'task.close', task: 'feat-own', record, session: 's', cwd: setup.worktree } as never, handlerContext(setup.worktree, asAgent(kind.env(setup, own), 'worker')));
	assert.deepEqual(ends(), [kind.task(own, 'merged')]);
	assert.match(said?.context ?? '', /^this worker session stays open: lagoon retire: spawnSync lagoon ETIMEDOUT$/m);

	sessions.push({ id: 'w1', dir: app, agent: 'work', role: 'main' });
	assert.equal((await request(app, asAgent(kind.env(setup, 'w1'), 'main', 'work'), ['new', '--to', 'infra', '--summary', 'A field'], 'Please.', host)).error, undefined);
	const thread = () => readThread([memoryHome(base)], 'a-field').sessions!;
	const receiver = asAgent(kind.env(setup, thread().receiver!.id), 'request');
	await request(infra, receiver, ['take', 'a-field'], '', host);
	await request(infra, receiver, ['answer', 'a-field'], 'Done: abc123.', host);
	asked.length = 0;
	const { out } = await request(app, asAgent(kind.env(setup, 'w2'), 'request', 'work'), ['done', 'a-field'], '', host);
	const both = [thread().asker!.id, thread().receiver!.id];
	assert.deepEqual(ends(), both.map((id) => kind.request(id, 'a-field')));
	for (const id of both) assert.match(out, new RegExp(`^request session ${id} stays open: lagoon retire: `, 'm'));
});

const TOOLS = ['--name', 'both-tools', 'Change both tools', '--done-when', 'both work'];

test('the result of a worker wakes a sleeping orchestrator whose Task is open; one whose Task is closed counts as ended until that is opened again', async () => {
	const setup = ownMachine();
	const { base, infra, main, repo, host, calls, sessions, told } = setup;
	assert.equal((await orchestrator(infra, main, TOOLS, host)).error, undefined);
	const own = sessions.at(-1)!;
	const env = agentEnv(base, own.id, 'orchestrator');
	for (const task of ['one', 'two', 'three']) assert.equal((await worker(repo.main, env, ['--name', task, 'Find it', '--done-when', 'it is found'], host)).error, undefined);
	const closers = ['one', 'two', 'three'].map((task) => readRecord(repo.main, task, base)!.header.session!.id);
	const close = async (i: number) => cli(host, repo.main, agentEnv(base, closers[i]!, 'worker'), ['task', 'close'], '**Done when:** holds — found\n');
	own.ended = true;

	calls.length = 0;
	await close(0);
	assert.deepEqual(calls.map((c) => c.slice(0, 2)), [['prompt', own.id], ['retire', closers[0]]]);

	closeRecord(setup, 'both-tools', 'not met — the user stopped it');
	calls.length = 0;
	const said = await close(1);
	assert.match(said.out, new RegExp(`^the result of Task two waits for session i1, the main session of Agent infra \\(the work of session ${own.id} is over\\): its next prompt brings it$`, 'm'));
	assert.deepEqual(calls.map((c) => c.slice(0, 2)), [['retire', closers[1]]], 'the orchestrator is not woken');
	assert.deepEqual(told.map((t) => t.slice(0, 2)), [['infra', undefined]], 'the host is given no session, since it still lists the orchestrator');
	assert.deepEqual(resultsHere(main, () => host).map(({ text }) => /^Task (\S+)/.exec(text)?.[1]), ['two']);

	openRecord(setup, 'both-tools');
	calls.length = 0;
	await close(2);
	assert.deepEqual(calls.map((c) => c.slice(0, 2)), [['prompt', own.id], ['retire', closers[2]]]);
});

test('a result that was left for a session while the host was down comes to the main session once the work of that one is over', async () => {
	const setup = ownMachine();
	const { base, infra, main, repo, host, sessions } = setup;
	await orchestrator(infra, main, TOOLS, host);
	const env = agentEnv(base, sessions.at(-1)!.id, 'orchestrator');
	await worker(repo.main, env, ['--name', 'one', 'Find it', '--done-when', 'it is found'], host);
	const down: AgentHost = { ...host, sessions: () => { throw new Error('the core is down'); } };
	await cli(down, repo.main, agentEnv(base, sessions.at(-1)!.id, 'worker'), ['task', 'close'], '**Done when:** holds — found\n');
	assert.equal(waitingResults(base).length, 1);
	assert.deepEqual(resultsHere(main, () => host), [], 'the orchestrator is at work');
	closeRecord(setup, 'both-tools', 'holds — tested');
	assert.equal(resultsHere(main, () => host).length, 1);
});

/** Agent infra's request session works on `first` and asks Agent tools for `second`, which that Agent's request session took. */
async function chain() {
	const setup = ownMachine();
	const { app, infra, tools, base, host, calls, sessions } = setup;
	const folderOf = host.folderOf;
	host.folderOf = (key) => ({ 'github.com/o/tools': tools, 'github.com/o/app': app })[key] ?? folderOf(key);
	const work = inSession(base, 'w1');
	const receiverOf = (id: string) => readThread([memoryHome(base)], id).sessions!.receiver!.id;
	await request(app, work, ['new', '--to', 'infra', '--summary', 'First'], 'x', host);
	const middle = sessions.find(({ id }) => id === receiverOf('first'))!;
	const inMiddle = agentEnv(base, middle.id, 'request');
	await request(infra, inMiddle, ['take', 'first'], '', host);
	await request(infra, inMiddle, ['new', '--to', 'tools', '--summary', 'Second'], 'x', host);
	const last = agentEnv(base, receiverOf('second'), 'request', 'tools');
	await request(tools, last, ['take', 'second'], '', host);
	calls.length = 0;
	return { ...setup, work, middle, inMiddle, last };
}

test('a question wakes a sleeping request session whose thread is open; once that has ended, a new one gets it', async () => {
	const { app, infra, tools, base, host, calls, sessions, work, middle, inMiddle, last } = await chain();
	middle.ended = true;
	await request(tools, last, ['ask', 'second'], 'Which one?', host);
	assert.deepEqual(calls.map((c) => c.slice(0, 2)), [['prompt', middle.id]]);
	await request(infra, inMiddle, ['reply', 'second'], 'This one.', host);

	calls.length = 0;
	await request(app, work, ['drop', 'first', 'not', 'needed'], '', host);
	assert.deepEqual(calls.map((c) => c.slice(0, 2)), [['prompt', middle.id], ['retire', middle.id]], 'the drop itself still reaches the session on the thread, also asleep');
	assert.ok(sessions.includes(middle), 'which lives on');

	calls.length = 0;
	const asked = await request(tools, last, ['ask', 'second'], 'And where?', host);
	assert.match(asked.out, /^started request session \S+ of Agent infra for the thread, with the nudge$/m);
	assert.equal(calls[0]![0], 'start');
	assert.notEqual(readThread([memoryHome(base)], 'second').sessions?.asker?.id, middle.id);
});

test('an answer for a worker whose Task is closed goes to a new request session, also when its worktree is gone', async () => {
	const setup = ownMachine();
	const { infra, tools, base, main, host, calls, sessions, worktree } = setup;
	const folderOf = host.folderOf;
	host.folderOf = (key) => (key === 'github.com/o/tools' ? tools : folderOf(key));
	await worker(infra, main, ownArgs(), host);
	const own = sessions.at(-1)!;
	const env = agentEnv(base, own.id, 'worker');
	await request(infra, env, ['new', '--to', 'tools', '--summary', 'A field'], 'x', host);
	const receiver = agentEnv(base, sessions.at(-1)!.id, 'request', 'tools');
	await request(tools, receiver, ['take', 'a-field'], '', host);
	assert.equal(isWorkOver(own, host, base), false);
	closeRecord(setup, 'feat-own', 'not met — it waits for the field');
	assert.equal(isWorkOver(own, host, base), true);
	rmSync(worktree, { recursive: true, force: true });
	assert.equal(isWorkOver(own, host, base), true);
	calls.length = 0;
	await request(tools, receiver, ['answer', 'a-field'], 'Done: abc123.', host);
	assert.deepEqual(calls.map((c) => c.slice(0, 1)), [['start']]);
});

/** The record of a closed Task leaves for the archive, as the next writes in the layer take it there. */
function archive({ repo, base }: Setup, task: string): void {
	const { path } = readRecord(repo.main, task, base)!;
	const to = join(dirname(dirname(path)), 'archive', 'tasks');
	mkdirSync(to, { recursive: true });
	renameSync(path, join(to, `${task}.md`));
	assert.equal(readRecord(repo.main, task, base), undefined);
}

test('a finished session that still lives does not hold back a next start in its place, and one in its last turn does', async () => {
	for (const [args, task, inTheWay] of [
		[ownArgs(), 'feat-own', /worker session \S+ already works in .*feat-own/],
		[['--name', 'why-slow', 'Find it', '--done-when', 'it is found'], 'why-slow', /worker session \S+ already works on Task why-slow/],
	] as const) {
		const setup = ownMachine();
		const { infra, main, host, sessions } = setup;
		assert.equal((await worker(infra, main, [...args], host)).error, undefined);
		const own = sessions.at(-1)!;
		assert.match((await worker(infra, main, [...args], host)).error ?? '', inTheWay, 'its Task is open');
		closeRecord(setup, task, 'holds — merged');
		archive(setup, task);
		own.doing = 'working';
		assert.match((await worker(infra, main, [...args], host)).error ?? '', inTheWay, 'the Cleanup runs');
		own.doing = 'idle';
		assert.equal((await worker(infra, main, [...args], host)).error, undefined);
	}
});

test('a finished session whose line of work is gone holds back no start in its place, and one at work still does', async () => {
	for (const isWorktreeGone of [false, true]) {
		const setup = ownMachine();
		const { base, infra, main, host, sessions, worktree } = setup;
		assert.equal((await worker(infra, main, ownArgs(), host)).error, undefined);
		const own = sessions.at(-1)!;
		loseLines(setup, [own.id]);
		assert.match((await worker(infra, main, ownArgs(), host)).error ?? '', /worker session \S+ already works in .*feat-own/, 'its Task is open');
		closeRecord(setup, 'feat-own', 'holds — merged');
		assert.equal(isFinished(own, host, base), true);
		archive(setup, 'feat-own');
		if (isWorktreeGone) git(setup.repo.main, 'worktree', 'remove', '--force', worktree);
		assert.equal(isFinished({ ...own, doing: 'working' }, host, base), false, 'the Cleanup runs');
		assert.equal((await worker(infra, main, ownArgs(), host)).error, undefined, isWorktreeGone ? 'without its worktree' : 'in its worktree');
	}
});

test('a finished worker whose line of work is gone and whose worktree is on another branch is at work again only with an open Task there', async () => {
	const setup = ownMachine();
	const { base, infra, main, host, sessions, repo, worktree } = setup;
	assert.equal((await worker(infra, main, ownArgs(), host)).error, undefined);
	const own = sessions.at(-1)!;
	loseLines(setup, [own.id]);
	closeRecord(setup, 'feat-own', 'holds — merged');
	git(worktree, 'checkout', '-q', '-b', 'feat/next');
	assert.equal(isFinished(own, host, base), true);
	const next = { id: 'feat-next', header: { schema: 1 as const, goal: 'Next', branch: 'feat/next', status: 'open' as const, started: '2026-12-31' }, sections: [] };
	putRecord(repo.main, next, base);
	assert.equal(isFinished(own, host, base), false);
});

test('a session with a named Task whose line of work is gone is finished by the record that names it', async () => {
	for (const [start, args, task] of [[worker, ['--name', 'why-slow', 'Find it', '--done-when', 'it is found'], 'why-slow'], [orchestrator, TOOLS, 'both-tools']] as const) {
		const setup = ownMachine();
		const { base, infra, main, host, sessions } = setup;
		assert.equal((await start(infra, main, [...args], host)).error, undefined);
		const own = sessions.at(-1)!;
		const other = { ...own, id: 'other' };
		loseLines(setup, [own.id]);
		const finished = () => [own, other].map((session) => isFinished(session, host, base));
		assert.deepEqual(finished(), [false, false], 'its Task is open');
		closeRecord(setup, task, 'not met — it stopped');
		assert.deepEqual(finished(), [true, false], 'no record names the other one');
		openRecord(setup, task);
		assert.deepEqual(finished(), [false, false], 'the Task is open again');
		closeRecord(setup, task, 'holds — found');
		archive(setup, task);
		assert.deepEqual(finished(), [true, false]);
		assert.equal((await start(infra, main, [...args], host)).error, undefined);
	}
});

test('a start with a name is refused while the session that its open Task names is here, with no line of work or one of another Task', async () => {
	const kinds = [[worker, ['--name', 'why-slow', 'Find it', '--done-when', 'it is found'], 'why-slow', 'worker'], [orchestrator, TOOLS, 'both-tools', 'orchestrator']] as const;
	for (const [start, args, task, role] of kinds) {
		const setup = ownMachine();
		const { base, calls, infra, main, host, sessions, repo } = setup;
		assert.equal((await start(infra, main, [...args], host)).error, undefined);
		const own = sessions.at(-1)!;
		const isRefused = async (when: string) => {
			calls.length = 0;
			assert.equal((await start(infra, main, [...args], host)).error, `${role} session ${own.id} already works on Task ${task}; give another --name for other work`, when);
			assert.deepEqual([calls, readRecord(repo.main, task, base)!.header.session], [[], named(own.id)], when);
		};
		loseLines(setup, [own.id]);
		await isRefused('with no line');
		own.ended = true;
		await isRefused('asleep');
		assert.equal((await worker(infra, main, ownArgs(), host)).error, undefined);
		closeRecord(setup, 'feat-own', 'holds — merged');
		writeLine(base, named(own.id), { task: 'feat-own', repo: repo.main });
		await isRefused('with the line of a closed Task');
		end(sessions, own.id);
		assert.equal((await start(infra, main, [...args], host)).error, undefined, 'the host lists it no more');
		assert.deepEqual(readRecord(repo.main, task, base)!.header.session, named(sessions.at(-1)!.id));
	}
});

test('a session counts as finished by its own work alone, and when its Task is not known it counts as one at work', async () => {
	const setup = ownMachine();
	const { base, infra, main, host, sessions } = setup;
	await worker(infra, main, ownArgs(), host);
	const own = sessions.at(-1)!;
	const finished = (more: Partial<HostAgentSession> = {}) => isFinished({ ...own, ...more }, host, base);
	assert.equal(finished(), false);
	closeRecord(setup, 'feat-own', 'not met — it stopped');
	assert.deepEqual([finished(), finished({ doing: 'idle' }), finished({ doing: 'asking' }), finished({ doing: 'working' }), finished({ doing: 'working', ended: true })], [true, true, false, false, true]);
	assert.deepEqual([finished({ role: 'main' }), finished({ role: undefined }), finished({ id: 'nobody', dir: setup.repo.main })], [false, false, false]);
	openRecord(setup, 'feat-own');
	assert.equal(finished(), false, 'the Task is open again');
	end(sessions, own.id);
	assert.deepEqual(readRecord(setup.repo.main, 'feat-own', base)?.header.starter, named('i1'));
});
