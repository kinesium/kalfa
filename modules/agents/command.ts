// `kalfa agents request`: the request threads between Agents (ADR 0005; threads.ts).
// A session acts as its Agent: the receiving Agent takes a thread, asks and
// answers; the asking Agent replies and marks it done; either side drops it.
// Each write is one commit in the Memory home, then a nudge to the other side
// (nudge.ts), which may start a request session for the thread; a done or a
// drop closes the thread's request sessions and brings the end of the thread
// to the session the user talks to (results.ts). `release` is the
// user's: the Module refuses it in an agent's shell (handlers.ts). `kalfa
// agents worker --for` gives a thread's work to a worker session, and `kalfa
// agents worker` gives one the work the user asked of this session (worker.ts).
// `kalfa agents orchestrator` gives work with several parts to an orchestrator session
// (orchestrator.ts); in such a session, and in a worker that finds a second part,
// a new request and a new worker become parts of its Task (leads.ts). A conversation, a session of no Agent, is the asker of the
// requests that its own session sent, and gets what comes back on them as
// results (conversation.ts).
import type { Adapter } from '../../src/adapters/adapter.ts';
import { type Agent, agentNamed, aRole, readRegistries, type Role, type TaskRole } from '../../src/core/agents.ts';
import { type AgentHost, agentHostOf, type HostOf } from '../../src/core/agent-host.ts';
import { isFirstInterface, isOperatorSession } from '../../src/core/delegation.ts';
import { KalfaError } from '../../src/core/errors.ts';
import type { HomeSyncOf } from '../../src/core/home-sync.ts';
import { type HostSession, hostSessionOf } from '../../src/core/host-session.ts';
import type { Place } from '../../src/core/memory/homes.ts';
import { withHomeLock } from '../../src/core/memory/home-lock.ts';
import { modeInWork } from '../../src/core/mode-in-work.ts';
import { sessionContext } from '../../src/core/memory/session-layers.ts';
import { mainCheckout } from '../../src/core/private-dir.ts';
import { isModuleOn } from '../../src/core/listed-modules.ts';
import { loadProject } from '../../src/core/project.ts';
import { CONVERSATION, isConversation } from '../../src/core/session-env.ts';
import { loadSettings } from '../../src/core/settings.ts';
import { SHORT_ID_FORM, taskShortId } from '../../src/core/short-id.ts';
import { taskIdOf } from '../../src/core/task-record.ts';
import { taskProject } from '../../src/core/task-store.ts';
import { WORK_KINDS } from '../../src/core/work-kind.ts';
import { choiceOf, type Command, type CommandGroup, commandGroup, parseCommandArgs, UsageError } from '../../src/cli/command.ts';
import { listAgents } from './list.ts';
import type { Io, TextNeed } from '../../src/cli/io.ts';
import { turnOn } from '../../src/cli/help.ts';
import { jsonOption, printJson } from '../../src/cli/json.ts';
import { Refusal, refusedJson } from '../../src/cli/refusal.ts';
import type { Kalfa, ModuleBranch } from '../../src/cli/module-commands.ts';
import { firstOf, plural, printDetail, printList, say } from '../../src/cli/output.ts';
import { isAskedBy, NO_WORKERS, tellConversation, waitsToBeTold } from './conversation.ts';
import { goOnHere, heldSide, heldThread, knowsOthers, moveSide, nextSide } from './elsewhere.ts';
import { addAgent, changeAgent, removeAgent } from './registry.ts';
import { closeSessions, type DeliveryDeps, deliverAll, deliveryLine, goOnNudge, leaveEnds, nudgesOf, recordDeliveries, renudgeDue, takeNudge } from './nudge.ts';
import { type LedTask, listPart, partsList, taskPart } from './leads.ts';
import { startOrchestrator } from './orchestrator.ts';
import { endMark } from './request-start.ts';
import { applyVerb, checkWritable, heldBy, isFromConversation, isLive, newThreadId, noteStep, openThread, readThread, type SessionRef, type Side, scanThreads, takeAnswerBack, type Thread, type Verb, writeThread } from './threads.ts';
import { requestDetailJson, requestJson, threadDetail, threadItem, waitLine } from './view.ts';
import { hostTextIn, isFromNoSession, type NoteCaller, type NoteOrder, type NoteStarted, startedJson, starterIn, startFromNote } from './note-start.ts';
import { bringTask, mainStarterWords, MODULE, type StartDeps, type Started, type Work } from './start.ts';
import { startOnce } from './start-once.ts';
import { checkThreadStart, startThreadWorker, startWorker, type WorkerDeps, type WorkerOrder } from './worker.ts';

interface Context {
	place: Place;
	/** The checkout it runs in, when that is a repository. */
	root?: string;
	agents: Agent[];
	/** The Agent this session acts as. */
	agent?: string;
	/** The name it has in a thread: its Agent's, or `conversation`. */
	name?: string;
	isConversation: boolean;
	/** The home of that Agent, so the one of its threads; for a conversation the home it writes to. */
	agentHome?: string;
	/** The session's role, as its session host named it. */
	role?: Role;
	session?: SessionRef;
	/** The user talks to this session, so nothing is typed into it: the result of what it started waits for their next prompt. */
	withOperator: () => boolean;
	isFirstInterface: () => boolean;
	host: () => AgentHost | undefined;
	/** What a nudge, or the end of a thread, needs to reach the other sessions. */
	delivery: () => DeliveryDeps;
}

function contextOf(io: Io, hostOf: HostOf): Context {
	const project = loadProject(io.cwd);
	let host: AgentHost | undefined | null = null;
	const { agent, place } = sessionContext(io.env, project);
	const agents = readRegistries(place.reads);
	const talks = isConversation(io.env);
	const theHost = () => (host === null ? (host = hostOf(io.env)) : host);
	return {
		place,
		root: project?.root,
		agents,
		agent: agent?.agent.name,
		name: talks ? CONVERSATION : agent?.agent.name,
		isConversation: talks,
		agentHome: talks ? place.home : agent?.agent.home,
		role: agent?.role,
		session: hostSessionOf(io.env),
		withOperator: () => isOperatorSession({ project, env: io.env }, theHost),
		isFirstInterface: () => isFirstInterface({ project, env: io.env }, theHost),
		host: theHost,
		delivery: () => ({ host: theHost(), agents, env: io.env }),
	};
}

const now = () => new Date().toISOString();

const noAgent = 'this session has no Agent: run it in a repository that one owns. The user gives this repository its Agent with kalfa agents add, in its folder';

/** Why a session of no Agent starts no other session. */
const noStarter = (ctx: Context): string => (ctx.isConversation ? NO_WORKERS : noAgent);

/** The side this session acts on in `thread`; the user where it is neither Agent and `operatorMay`. */
function sideOf(thread: Thread, ctx: Context, operatorMay: boolean): Side {
	if (ctx.isConversation) {
		if (isAskedBy(thread, ctx.session)) return 'asker';
		throw new KalfaError(`this session is a conversation, and it did not ask '${thread.id}'; only the session that asked acts as the asker`);
	}
	const own = ctx.agentHome === thread.home ? ctx.agent : undefined;
	if (own === thread.to) return 'receiver';
	if (own === thread.from.agent) return 'asker';
	if (operatorMay && !ctx.agent) return 'operator';
	throw new KalfaError(ctx.agent ? `this session is Agent ${ctx.agent}'s; '${thread.id}' is between ${thread.from.agent} and ${thread.to}` : noAgent);
}

async function textOf(io: Io, need: TextNeed): Promise<string | undefined> {
	return (await io.stdin(need)).trim() || undefined;
}

/** The parent of a new request: the thread named, else the one taken thread this session works on. */
function parentOf(ctx: Context, agent: string, named: string | undefined, threads: readonly Thread[]): Thread | undefined {
	if (named) {
		const parent = readThread(ctx.place.reads, named);
		if (parent.to !== agent || !isLive(parent)) throw new KalfaError(`--for names a live thread to Agent ${agent}; '${named}' is ${parent.status}, to ${parent.to}`);
		return parent;
	}
	const held = heldBy(threads.filter((t) => t.home === ctx.agentHome), agent, ctx.session);
	if (held.length > 1) throw new UsageError(`this session works on ${held.length} threads (${held.map((t) => t.id).join(', ')}); name the one this request serves with --for <id>`);
	return held[0];
}

/** Refuses a request to an Agent that does not exist, and one whose text would cross the boundary between the two homes (ADR 0004). */
function refuseCrossing({ agents, agent, agentHome, isConversation, place }: Context, to: string): void {
	if (!agentNamed(agents, to)) throw new KalfaError(`no Agent ${to} in the registry\nAll of them: kalfa agents list`);
	if (!agentNamed(agents, to, agentHome)) {
		if (isConversation) throw new KalfaError(`this conversation counts as Local here, and Agent ${to} has a Shared project: no request goes between them (ADR 0004); tell the user, who carries it by hand`);
		throw new KalfaError(`a request thread lies in the home of both its Agents, and one of ${agent} and ${to} has a Shared project, the other a Local one: no request goes between them (ADR 0004); tell the user, who carries it by hand`);
	}
	if (agentHome !== place.home) {
		throw new KalfaError(`Agent ${agent} has a Shared project, and this folder counts as a Local one, so no request of that Agent is written from here (ADR 0004): run it in the Agent's repository`);
	}
}

/** How the Task goes on now, which its parts take from it. */
const modeOf = ({ record, repo }: LedTask, env: NodeJS.ProcessEnv): Work['mode'] => modeInWork(record, taskProject(repo, env), env);

async function create(args: string[], io: Io, hostOf: HostOf): Promise<number> {
	const { values } = parseCommandArgs(args, { to: { type: 'string' }, summary: { type: 'string' }, for: { type: 'string' } });
	if (!values.to || !values.summary) throw new UsageError('give --to <agent> and --summary "<one line>", and the request on stdin');
	const ctx = contextOf(io, hostOf);
	const { name: agent, session } = ctx;
	if (!agent) throw new KalfaError(noAgent);
	if (ctx.isConversation && !session) throw new KalfaError('a conversation is known by its session, and no session host names this one (KALFA_HOST and KALFA_SESSION), so no answer could come back');
	if (ctx.isConversation && values.for) throw new KalfaError('a conversation takes no request, so its own serve none: leave out --for');
	refuseCrossing(ctx, values.to);
	const text = await textOf(io, 'needed');
	if (!text) throw new UsageError('give the request on stdin: what, why, which commit, and the proof you need');
	const own = partsList('request', ctx.root, ctx.host(), io.env);
	const { to, summary } = values;
	const { home, reads } = ctx.place;
	const thread = withHomeLock(home, () => {
		const parent = parentOf(ctx, agent, values.for, scanThreads(reads).threads);
		const thread = openThread({ id: newThreadId(reads, summary), home, summary, from: { agent, ...(session ? { session } : {}) }, to, text, at: now(), parent });
		writeThread(thread, `request new ${thread.id}: ${thread.from.agent} → ${thread.to}, hop ${thread.hops}`);
		return thread;
	});
	say(io, `Thread ${thread.id}: ${ctx.isConversation ? 'this conversation' : `Agent ${thread.from.agent}`} asks Agent ${thread.to} (hop ${thread.hops}${thread.parent ? `, it serves ${thread.parent}` : ''}).`);
	if (own) io.out(listPart(own, { thread: thread.id }, modeOf(own, io.env), io.env));
	if (thread.waits) {
		say(io, `It is past ${thread.hops - 1} requests in a chain, so ${waitLine(thread)}.`);
		return 0;
	}
	const deliveries = await deliverAll(nudgesOf(thread, 'request', 'asker'), ctx.delivery());
	for (const line of recordDeliveries(thread, deliveries, true, now(), io.env).lines) say(io, line);
	if (ctx.isConversation) say(io, "Do not wait in this turn: each question, and the answer, waits here until the user's next prompt brings it; this conversation replies, checks the answer and says done.");
	else say(io, ctx.withOperator() ? `Do not wait in this turn: a request session of Agent ${ctx.agent} answers its questions and checks the answer, and the end of the thread waits here until the user's next prompt brings it.` : 'Do not wait in this turn: the answer comes as a later prompt.');
	return 0;
}

/** take, ask, reply, note, answer, done, drop, release: one message on one thread, then its nudges; a thread that ends closes its request sessions. */
function act(verb: Exclude<Verb, 'request'>, hostOf: HostOf) {
	return async (args: string[], io: Io): Promise<number> => {
		const { positionals } = parseCommandArgs(args, {}, true);
		const [id, ...words] = positionals;
		if (!id) throw new UsageError(`give the thread's id: kalfa agents request ${verb} <id>`);
		if (words.length && verb !== 'drop') throw new UsageError(`${verb} takes the id only; a text goes on stdin`);
		const ctx = contextOf(io, hostOf);
		const text = words.join(' ').trim() || (verb === 'take' || verb === 'release' ? undefined : await textOf(io, verb === 'done' || verb === 'drop' ? 'optional' : 'needed'));
		const { thread, side, next } = withHomeLock(ctx.place.home, () => {
			const thread = readThread(ctx.place.reads, id);
			const side = verb === 'release' && !ctx.isConversation ? 'operator' : sideOf(thread, ctx, verb === 'drop');
			const next = applyVerb(thread, verb, { side, by: side === 'operator' ? 'operator' : ctx.name!, at: now(), text, session: ctx.session });
			writeThread(next, `request ${verb} ${id} (${side === 'operator' ? 'the user' : ctx.name})`);
			return { thread, side, next };
		});
		say(io, `'${id}' is ${next.status} now.`);
		const deliveries = await deliverAll(nudgesOf(next, verb, side, thread), ctx.delivery());
		const { thread: written, lines } = recordDeliveries(next, deliveries, verb === 'release', now(), io.env);
		for (const line of [...lines, ...tellConversation(written, ctx.delivery())]) say(io, line);
		if (verb === 'done' || verb === 'drop') for (const line of [...leaveEnds(written, ctx.session, ctx.delivery()), ...(await closeSessions(written, ctx.host(), io.env))]) say(io, line);
		if (verb === 'take') {
			say(io, '');
			printDetail(io, threadDetail(next));
		}
		return 0;
	};
}

/** The user said to go on here with work that a session on another machine holds (elsewhere.ts). */
const hereOption = { here: { type: 'boolean' } } as const;
const workerOptions = { ...hereOption, branch: { type: 'string' }, base: { type: 'string' }, name: { type: 'string' }, 'done-when': { type: 'string' }, kind: { type: 'string' }, repo: { type: 'string' } } as const;

const noteOptions = { note: { type: 'string' }, starter: { type: 'string' }, ...jsonOption } as const;
const noteHelp: [string, string] = ['--note', "the work of a Note with the user's yes: the goal, the Done when and the kind come from it, and the same step ties it to the Task. One in Ready is guided, and its session writes the parts that it does not have yet; one that is marked as autonomous asks nothing. Refused without either, for a Note that has a Task, on another machine than that of the yes, and for a marked one in a project that is closed to such work or with a part missing. A Note in Ready whose Task has ended starts a new one once the user moved it to Ready again after that; a marked one goes on once the user has replied to that Task, as a new Task with a new --branch or --name: after a change they want in place of a part, from origin's default branch; after an answer to a stopped one, from its branch; after an undo, to take back what the card merged"];

const hostHelp: readonly [string, string][] = [
	['--starter', "with --note, from no session, as the session host runs it: the session that gets the result; without it the main session of the Agent where the user types next does. The Agent is the owner of the Note's project then, and a text on stdin, at most 32,000 characters, stands in the first prompt"],
	['--json', 'with --note: the Task and its session, or the reason of a refusal, for a program. The same command goes on after a start that was cut off'],
];

/** Refuses the options of a start from a Note beside any other. */
function checkWithNote({ note, starter, json }: { note?: string; starter?: string; json?: boolean }): void {
	if (note === undefined && (starter !== undefined || json)) throw new UsageError(`${starter !== undefined ? '--starter' : '--json'} goes with --note`);
}

/** Refuses what a Note says itself beside `--note`. */
function checkNoteAlone(note: string, values: { 'done-when'?: string; kind?: string; for?: string; here?: boolean }, words: readonly string[]): void {
	if (!note.trim()) throw new UsageError('give the id of the Note: --note <id>');
	if (words.length || values['done-when'] !== undefined || values.kind !== undefined) throw new UsageError('--note takes the goal, the Done when and the kind from the Note, so give none of them beside it');
	if (values.for !== undefined) throw new UsageError('--note is the work of a Note and --for that of a request, so give one of them');
	if (values.here) throw new UsageError('--here goes on with a Task that is there, and --note starts one');
}

const kindHelp: [string, string] = ['--kind', `the kind of the work, for its Task and the first prompt: ${WORK_KINDS.join(', ')}`];

/** The options and the goal's words of a worker's start. */
interface WorkerArgs {
	values: { branch?: string; base?: string; name?: string; 'done-when'?: string; kind?: string; repo?: string; here?: boolean };
	words: string[];
}

/** What a worker's start takes after the command and the thread. */
const ORDER = '--branch <name> (or --name <name>, for work with no file of the repository as its result) "<goal>" --done-when "<finish line>"';

const onOneLine = (text = ''): string => text.replace(/\s+/g, ' ').trim();

/** The goal in the words and the finish line of new work; `undefined` when one of them is missing. Work that goes on here (`here`) has them, and its kind, in its Task. */
function workOf(values: { 'done-when'?: string; kind?: string; here?: boolean }, words: readonly string[]): Work | undefined {
	const kind = choiceOf('kind', values.kind, WORK_KINDS);
	const work = { goal: onOneLine(words.join(' ')), doneWhen: onOneLine(values['done-when']), ...(kind && { kind }) };
	return (work.goal && work.doneWhen) || (values.here && !work.goal && !work.doneWhen && !kind) ? work : undefined;
}

/** Where a worker works, by its options; `undefined` when they do not say it. */
function whereOf({ branch, base, name }: WorkerArgs['values']): { name: string } | { branch: string; base?: string } | undefined {
	if (name !== undefined && (branch !== undefined || base !== undefined)) throw new UsageError('--name starts a worker with no branch, so it goes with neither --branch nor --base');
	if (name) return { name };
	return branch ? { branch, base } : undefined;
}

/** The order in the options and the goal's words; `undefined` when a part of it is missing. */
function orderOf(values: WorkerArgs['values'], words: readonly string[]): WorkerOrder | undefined {
	const [where, work] = [whereOf(values), workOf(values, words)];
	return where && work && { ...where, ...work };
}

/**
 * A worker works in the repository of its Agent, so no option names one. A
 * session that loaded the skills before 2026-12-13 still gives `--repo`: the
 * key of that repository changes nothing, and another one is refused, so its
 * work never starts in the wrong repository.
 */
function checkOldRepo(repo: string | undefined, agent: Agent, io: Io): void {
	if (repo === undefined || !agent.store) return;
	if (repo !== agent.store) {
		throw new KalfaError(`a worker of Agent ${agent.name} works in the Agent's repository, ${agent.store}, not in ${repo}; work in another Agent's repository is a request to that Agent (kalfa agents request new)`);
	}
	say(io, "--repo is not needed any more: a worker works in the repository of this session's Agent.");
}

/** What a start asks of the machine it runs on: its harnesses, its session host, and the sync that brings in a Task of another one. */
interface Machine {
	adapters: ReadonlyMap<string, Adapter>;
	hostOf: HostOf;
	homeSyncOf?: HomeSyncOf;
}

/** What the start of a session with the role `role` needs from this session's machine; refused without a host that knows Agents. */
function startDeps(ctx: Context, io: Io, role: TaskRole): StartDeps {
	const host = ctx.host();
	if (!host) throw new Refusal('no-host', `${aRole(role)} session needs a session host with Agents, such as booster or Casterm, on this machine`);
	return { host, env: io.env, settings: loadSettings(io.env), place: ctx.place, now: now() };
}

/** What a worker start needs. */
const workerDeps = (ctx: Context, io: Io, adapters: ReadonlyMap<string, Adapter>): WorkerDeps => ({ ...startDeps(ctx, io, 'worker'), adapters });

const shortIdOfStart = ({ dir, task }: Started, env: NodeJS.ProcessEnv): string => `Its short id is ${taskShortId(taskProject(dir, env), task)}: name the session to the user by its name and this id.`;

/** Says what a start made, and where the worker's close reports. */
function printStart(io: Io, agent: Agent, started: Started, noted: string, report: string): void {
	for (const note of started.notes) say(io, note);
	say(io, `Started worker session ${started.session} of Agent ${agent.name} in ${started.dir} on Task ${started.task}${noted}.`);
	say(io, shortIdOfStart(started, io.env));
	say(io, `${report}: do not wait in this turn.`);
}

/** Gives the work of a thread to a worker session in the Agent's repository; an answered one is taken again first, so a done of the asker comes either before the start, which it stops, or after it, and is refused. */
async function threadWorker(id: string, { values, words }: WorkerArgs, io: Io, machine: Machine): Promise<number> {
	const order = orderOf(values, words);
	if (!order) throw new UsageError(`give kalfa agents worker --for ${id} ${ORDER}`);
	const ctx = contextOf(io, machine.hostOf);
	if (ctx.role === 'worker') throw new KalfaError(`a worker session does not give the work of a request to a worker: the request session of '${id}' does`);
	const thread = readThread(ctx.place.reads, id);
	if (sideOf(thread, ctx, false) !== 'receiver') throw new KalfaError(`only the receiving Agent, ${thread.to}, gives '${id}' to a worker`);
	checkWritable(thread);
	const agent = agentNamed(ctx.agents, thread.to, thread.home)!;
	const deps = { ...workerDeps(ctx, io, machine.adapters), here: values.here };
	checkOldRepo(values.repo, agent, io);
	for (const line of await bringTask(agent, 'worker', order, deps, machine.homeSyncOf)) say(io, line);
	const { notes, moves } = checkThreadStart(thread, order, ctx.session, deps);
	for (const line of notes) say(io, line);
	if (thread.status === 'answered') {
		takeAnswerBack(thread.home, id, { by: agent.name, at: now(), text: `The work goes on after the answer, so the thread is taken again and another answer follows. A worker starts for: ${order.goal || 'the work of its Task'}` });
		say(io, `'${id}' is taken again: its answer does not stand any more, so answer it again once the work is done, also when no worker starts now.`);
	}
	const { started, note } = await startThreadWorker(thread, agent, order, deps);
	let noted = '; the thread notes it';
	try {
		if (moves) moveSide(thread, 'receiver', ctx.session!);
		noteStep(thread.home, id, { by: agent.name, at: now(), text: note }, `worker ${started.session}`);
	} catch (error) {
		// The worker runs already, so its start is told in any case.
		if (!(error instanceof KalfaError)) throw error;
		noted = `, but the thread does not note it: ${error.message}`;
	}
	printStart(io, agent, started, noted, ctx.withOperator() ? 'Its Task close writes the result in the thread, and a request session checks it and answers' : 'Its Task close writes the result in the thread and nudges this session');
	return 0;
}

const RESULT_WAITS = "Its result waits here until the user's next prompt brings it";

/** A session that may start work for itself, with what the start needs. */
interface Starting<Deps extends StartDeps> {
	ctx: Context;
	agent: Agent;
	session: HostSession;
	deps: Deps;
}

/** This session as one that starts workers, with the Task that lists them where it leads one; refused where it is none. */
function workerStarter(io: Io, machine: Machine): Starting<WorkerDeps> & { own?: LedTask } {
	const ctx = contextOf(io, machine.hostOf);
	if (!ctx.agent) throw new KalfaError(noStarter(ctx));
	if (ctx.role === 'request') throw new KalfaError("a request session gives its thread's work to a worker: kalfa agents worker --for <id>");
	const deps = workerDeps(ctx, io, machine.adapters);
	if (!ctx.session) throw new KalfaError(`run it in a session of ${deps.host.name}: the result of the worker's Task is for the session that starts it`);
	return { ctx, agent: agentNamed(ctx.agents, ctx.agent, ctx.agentHome)!, session: ctx.session, deps, own: partsList('worker', ctx.root, deps.host, io.env) };
}

const tellsLater = (ctx: Context): string => (ctx.withOperator() ? RESULT_WAITS : 'Its Task close tells this session the result, as a later prompt');

/** Gives work the user asked of this session to a worker session, with no request thread. */
async function ownWorker({ values, words }: WorkerArgs, io: Io, machine: Machine): Promise<number> {
	const [where, given] = [whereOf(values), workOf(values, words)];
	if (!where || !given) throw new UsageError(`give ${ORDER}`);
	const { ctx, agent, session, deps, own } = workerStarter(io, machine);
	checkOldRepo(values.repo, agent, io);
	const order: WorkerOrder = { ...where, ...given, mode: own && modeOf(own, io.env) };
	const goesOn = { ...deps, here: values.here };
	for (const line of await bringTask(agent, 'worker', order, goesOn, machine.homeSyncOf)) say(io, line);
	const source = { starter: session };
	const started = await startOnce('worker', source, agent, order, goesOn, (host) => startWorker(source, agent, order, { ...goesOn, host }));
	printStart(io, agent, started, '', tellsLater(ctx));
	if (own) io.out(listPart(own, taskPart(own, started.task, mainCheckout(started.dir)), order.mode, io.env));
	return 0;
}

/** Runs a start from a Note; with `json` its refusal is a document too. */
async function noteStart(order: NoteOrder, caller: NoteCaller, host: AgentHost, json: boolean | undefined, io: Io, { adapters }: Pick<Machine, 'adapters'>): Promise<NoteStarted> {
	return startFromNote(order, caller, { env: io.env, host, settings: loadSettings(io.env), adapters, now: now(), findsSession: !!json || !('session' in caller) });
}

/** The session host starts the work of a card itself, from no session. */
async function startByHost(order: NoteOrder, starter: string | undefined, json: boolean | undefined, io: Io, machine: Omit<Machine, 'homeSyncOf'>): Promise<number> {
	const host = machine.hostOf(io.env);
	if (!host) throw new Refusal('no-host', 'no session host with Agents, such as booster or Casterm, on this machine');
	const started = await noteStart(order, { starter }, host, json, io, machine);
	if (json) {
		printJson(io, { ...startedJson(started, order, host, io.env) });
		return 0;
	}
	for (const line of started.notes) say(io, line);
	if (started.how === 'started') say(io, `Started ${order.role} session ${started.session} of Agent ${started.agent.name} in ${started.dir} on Task ${started.task}. Its result goes to ${starter === undefined ? mainStarterWords(started.agent.name) : `session ${starter}`}.`);
	return 0;
}

/** A session starts the work of a Note, as its own. */
async function startByThis(order: NoteOrder, values: { json?: boolean; repo?: string }, io: Io, machine: Machine): Promise<number> {
	const starting: Starting<StartDeps> & { own?: LedTask } = order.role === 'worker' ? workerStarter(io, machine) : orchestratorStarter(io, machine);
	const { ctx, agent, session, deps, own } = starting;
	if (!values.json) checkOldRepo(values.repo, agent, io);
	const started = await noteStart(order, { session, agent, place: ctx.place }, deps.host, values.json, io, machine);
	const part = own && taskPart(own, started.task, mainCheckout(started.dir));
	if (values.json) {
		const notes = own ? [...started.notes, listPart(own, part!, modeOf(own, io.env), io.env)] : started.notes;
		printJson(io, { ...startedJson({ ...started, notes }, order, deps.host, io.env) });
		return 0;
	}
	if (order.role === 'worker') printStart(io, agent, started, '', tellsLater(ctx));
	else printOrchestrator(io, agent, started, started.mode);
	if (own) io.out(listPart(own, part!, modeOf(own, io.env), io.env));
	return 0;
}

/** Refuses a session where the Module is off, as the CLI refuses any command of such a Module. Both commands run with it off too: the session host calls them from any folder and needs the reason as a document, and for it the repository of the work decides. */
function requireModule({ cwd, env }: Io): void {
	if (!isModuleOn(MODULE, { project: loadProject(cwd), machine: loadSettings(env), env })) throw new Refusal('module-off', turnOn(MODULE).join('\n'));
}

/** `--note` of both commands. */
async function startNote(order: NoteOrder, values: { starter?: string; json?: boolean; repo?: string }, io: Io, machine: Machine): Promise<number> {
	const byHost = isFromNoSession(io.env, machine.adapters);
	if (!byHost && values.starter !== undefined) throw new UsageError('--starter is for a start from no session: a session is itself the starter of what it starts');
	const starter = starterIn(values.starter);
	const hostText = byHost ? hostTextIn(await io.stdin('optional')) : undefined;
	try {
		if (!byHost) requireModule(io);
		return byHost ? await startByHost({ ...order, hostText }, starter, values.json, io, machine) : await startByThis(order, values, io, machine);
	} catch (error) {
		const refused = values.json && refusedJson(error);
		if (refused) printJson(io, { action: 'start', refused });
		throw error;
	}
}

/** `kalfa agents worker`: with `--for`, the work of that request, else what the user asked of this session. */
async function giveWork(args: string[], io: Io, machine: Machine): Promise<number> {
	const { values, positionals: words } = parseCommandArgs(args, { ...workerOptions, ...noteOptions, for: { type: 'string' } }, true);
	const { for: id, note, starter, json, ...order } = values;
	checkWithNote(values);
	if (note !== undefined) {
		checkNoteAlone(note, values, words);
		const where = whereOf(values);
		if (!where) throw new UsageError('give --branch <name>, or --name <name> for work with no file of the repository as its result');
		return startNote({ note, role: 'worker', where }, { starter, json, repo: values.repo }, io, machine);
	}
	requireModule(io);
	return id === undefined ? ownWorker({ values: order, words }, io, machine) : threadWorker(id, { values: order, words }, io, machine);
}

/** The form of the old name `kalfa request worker <id>`, with the id as the first word. */
async function threadWorkerOnce(args: string[], io: Io, machine: Machine): Promise<number> {
	const { values, positionals } = parseCommandArgs(args, workerOptions, true);
	const [id, ...words] = positionals;
	if (!id) throw new UsageError(`give the request's id, and ${ORDER}`);
	requireModule(io);
	return threadWorker(id, { values, words }, io, machine);
}

const FOR_THE_OPERATOR = "only a session the user talks to starts an orchestrator: an Agent's main session, or one with no role in the Agent's repository";

/** This session as one that starts orchestrators; refused where it is none. */
function orchestratorStarter(io: Io, { hostOf }: Pick<Machine, 'hostOf'>): Starting<StartDeps> {
	const ctx = contextOf(io, hostOf);
	if (!ctx.agent) throw new KalfaError(noStarter(ctx));
	if (ctx.role && ctx.role !== 'main') throw new KalfaError(`${FOR_THE_OPERATOR}; the role of this one is ${ctx.role}`);
	const deps = startDeps(ctx, io, 'orchestrator');
	if (!ctx.session || !ctx.isFirstInterface()) throw new KalfaError(`${FOR_THE_OPERATOR}, that ${deps.host.name} runs`);
	return { ctx, agent: agentNamed(ctx.agents, ctx.agent, ctx.agentHome)!, session: ctx.session, deps };
}

function printOrchestrator(io: Io, agent: Agent, started: Started, mode: Work['mode']): void {
	for (const note of started.notes) say(io, note);
	say(io, `Started orchestrator session ${started.session} of Agent ${agent.name} in ${started.dir} on Task ${started.task}.`);
	say(io, shortIdOfStart(started, io.env));
	say(io, `${mode ? 'It is autonomous, so it asks the user nothing.' : 'It asks the user in its own session.'} ${RESULT_WAITS}: do not wait in this turn.`);
}

/** Gives work with several parts, which the user asked of this session, to an orchestrator session. */
async function orchestrate(args: string[], io: Io, machine: Machine): Promise<number> {
	const { values, positionals } = parseCommandArgs(args, { ...hereOption, ...noteOptions, name: { type: 'string' }, plan: { type: 'string' }, 'done-when': { type: 'string' }, kind: { type: 'string' } }, true);
	const { note, name, plan } = values;
	checkWithNote(values);
	if (note !== undefined) {
		checkNoteAlone(note, values, positionals);
		if (!name) throw new UsageError('give --name <name>');
		return startNote({ note, role: 'orchestrator', where: { name }, plan }, values, io, machine);
	}
	requireModule(io);
	const given = workOf(values, positionals);
	if (!name || !given) throw new UsageError('give --name <name> "<goal>" --done-when "<finish line>"');
	const { agent, session, deps } = orchestratorStarter(io, machine);
	const order = { name, ...given, plan };
	const goesOn = { ...deps, here: values.here };
	for (const line of await bringTask(agent, 'orchestrator', order, goesOn, machine.homeSyncOf)) say(io, line);
	const source = { starter: session };
	const started = await startOnce('orchestrator', source, agent, order, goesOn, (host) => startOrchestrator(source, agent, order, { ...goesOn, host }));
	printOrchestrator(io, agent, started, undefined);
	return 0;
}

/**
 * Sends again the nudge of each thread whose receiver has not taken it for a
 * while: of every home when it runs outside a repository, as the session host
 * does, else of the home this project's threads are in. It also tells each
 * conversation of this machine what came back on its requests by the sync. With
 * an id it is that thread alone, at once.
 */
async function nudge(args: string[], io: Io, hostOf: HostOf): Promise<number> {
	const { values, positionals } = parseCommandArgs(args, hereOption, true);
	const [id] = positionals;
	if (positionals.length > 1 || (values.here && !id)) throw new UsageError(`give ${values.here ? 'the id of the thread that goes on here' : 'one id, or none for every thread that is due'}`);
	const ctx = contextOf(io, hostOf);
	if (id) return nudgeOne(readThread(ctx.place.reads, id), !!values.here, ctx, io);
	let others: boolean | undefined;
	const { threads } = scanThreads(ctx.root ? [ctx.place.home] : ctx.place.reads);
	for (const thread of threads.filter((t) => waitsToBeTold(t, io.env))) for (const line of tellConversation(thread, ctx.delivery())) say(io, `${thread.id}: ${line}`);
	const due = threads.filter((t) => renudgeDue(t, Date.now(), () => (others ??= knowsOthers(io.env))));
	if (!due.length) return 0;
	const host = ctx.host();
	if (!host) {
		say(io, `${due.length} thread(s) not taken, and no session host with Agents, such as booster or Casterm, to nudge their receivers`);
		return 0;
	}
	for (const thread of due) {
		const deliveries = await deliverAll([takeNudge(thread)], ctx.delivery());
		for (const line of recordDeliveries(thread, deliveries, true, now(), io.env).lines) say(io, `${thread.id}: ${line}`);
	}
	return 0;
}

/** One thread, by its id: the nudge to take it, or a request session here for the side that a session on another machine holds. */
async function nudgeOne(thread: Thread, here: boolean, ctx: Context, io: Io): Promise<number> {
	if (!isLive(thread)) throw new KalfaError(`'${thread.id}' is ${thread.status}`);
	if (thread.waits) throw new KalfaError(`'${thread.id}': ${waitLine(thread)}`);
	const held = heldSide(thread, io.env);
	if (!held && isFromConversation(thread) && nextSide(thread) === 'asker') {
		const lines = tellConversation(thread, ctx.delivery());
		say(io, ...(lines.length ? lines : [`the conversation that asked '${thread.id}' was told already`]));
		return 0;
	}
	if (!held && thread.status !== 'open') throw new KalfaError(`no session on another machine holds '${thread.id}', and the next step of each side nudges the other one by itself`);
	const notes = held ? goOnHere(heldThread(thread, held.by, `kalfa agents request nudge ${thread.id} --here`), here, io.env) : [];
	checkWritable(thread);
	for (const line of notes) say(io, line);
	const deliveries = await deliverAll([held ? goOnNudge(thread, held.side) : takeNudge(thread, here)], ctx.delivery());
	const [delivery] = deliveries;
	if (!held) for (const line of recordDeliveries(thread, deliveries, true, now(), io.env).lines) say(io, line);
	else say(io, deliveryLine(delivery!));
	// The end of a request goes to the session that asked for it, so this one has that now, when there is one.
	if (held && (delivery?.how === 'started' || delivery?.how === 'late')) {
		moveSide(thread, held.side, held.side === 'asker' && ctx.session ? ctx.session : delivery.session, delivery.session);
		endMark({ agent: delivery.agent, home: thread.home, thread: thread.id, side: held.side }, io.env);
	}
	return delivery?.how === 'none' ? 1 : 0;
}

async function list(args: string[], io: Io, hostOf: HostOf): Promise<number> {
	const { values } = parseCommandArgs(args, { ...jsonOption, all: { type: 'boolean' } });
	const ctx = contextOf(io, hostOf);
	const scan = scanThreads(ctx.place.reads);
	const threads = values.all ? scan.threads : scan.threads.filter(isLive);
	if (values.json) {
		printJson(io, { requests: threads.map(requestJson), problems: scan.problems });
		return 0;
	}
	const ended = scan.threads.filter((thread) => !isLive(thread)).length;
	const { shown, left } = firstOf(threads, values.all, 'live requests');
	printList(io, {
		title: ['Requests', `${scan.threads.length - ended} live, ${ended} ended`],
		groups: [{ items: shown.map((thread) => threadItem(thread, io.env)) }],
		left: [...left, ...(ended && !values.all ? [`${plural(ended, 'ended request')} left out: --all`] : [])],
	});
	for (const problem of scan.problems) io.err(`kalfa: thread left out: ${problem}`);
	return 0;
}

async function show(args: string[], io: Io, hostOf: HostOf): Promise<number> {
	const { values, positionals } = parseCommandArgs(args, jsonOption, true);
	const [id] = positionals;
	if (!id || positionals.length > 1) throw new UsageError("give one thread's id");
	const thread = readThread(contextOf(io, hostOf).place.reads, id);
	if (values.json) printJson(io, { request: requestDetailJson(thread) });
	else printDetail(io, threadDetail(thread));
	return 0;
}

/** Loaded when it runs, as `continue` is. */
export const findCommand = (hostOf: HostOf = agentHostOf): Command => ({
	name: 'find',
	audience: 'agent',
	summary: 'The work and its session that a short id names',
	usage: '<short id> [--json]',
	about: `The user refers to a worker, an orchestrator or a request session by its short id: ${SHORT_ID_FORM}. It runs in any folder.`,
	run: async (args, io) => (await import('./find.ts')).runFind(args, io, hostOf),
});

/** Loaded when it runs, since it needs the sync, which would make every hook start slower. */
export const continueCommand = (adapters: ReadonlyMap<string, Adapter>, hostOf: HostOf = agentHostOf): Command => ({
	name: 'continue',
	audience: 'person',
	summary: 'Go on here with a Task of another machine',
	usage: ['[--json]', '<task> [--project <key>] [--json]'],
	about: "Without a Task it shows those whose session or code is on another machine, as of the last sync. With one it brings the code, moves the Task here and has a session go on with it, without a further question. The result goes to the Agent's main session here.",
	options: [['--project', 'the project key, where two projects have a Task of that name']],
	sends: true,
	run: async (args, io) => (await import('./continue.ts')).runContinue(args, io, adapters, hostOf),
});

/** The registry, the request threads, the workers, the orchestrators and the work of other machines. */
export const agentsBranch = ({ adapters, homeSyncOf }: Pick<Kalfa, 'adapters' | 'homeSyncOf'>): ModuleBranch => ({
	commands: [listAgents, addAgent, changeAgent, removeAgent, requestCommand(), workerCommand(adapters, agentHostOf, homeSyncOf), orchestratorCommand(adapters, agentHostOf, homeSyncOf), findCommand(), continueCommand(adapters)],
});

export function requestCommand(hostOf: HostOf = agentHostOf): CommandGroup {
	return commandGroup({
		name: 'request',
		old: 'request',
		commands: [
			{ name: 'list', audience: 'person', summary: 'The requests between Agents that go on', usage: '[--all] [--json]', options: [['--all', 'those that ended too']], run: (args, io) => list(args, io, hostOf) },
			{ name: 'show', audience: 'person', summary: 'One request, with what each side wrote', usage: '<id> [--json]', run: (args, io) => show(args, io, hostOf) },
			{ name: 'release', audience: 'person', summary: 'Let a request go on that waits for you', usage: '<id>', about: 'Yours alone: an agent is refused it. A request past the third one of its chain waits for it.', run: act('release', hostOf) },
			{ name: 'new', audience: 'agent', summary: 'Ask another Agent for work that it owns', usage: '--to <agent> --summary "<one line>" [--for <thread>]', about: 'The request comes on stdin: what, why, which commit, the proof wanted.', run: (args, io) => create(args, io, hostOf) },
			{ name: 'take', audience: 'agent', summary: 'Take a request: the proof of delivery', usage: '<id>', about: 'For the receiving Agent, at once.', run: act('take', hostOf) },
			{ name: 'ask', audience: 'agent', summary: 'Ask the Agent back', usage: '<id>', about: 'For the receiving Agent; the question comes on stdin.', run: act('ask', hostOf) },
			{ name: 'note', audience: 'agent', summary: 'Note a step of the work', usage: '<id>', about: 'For the receiving Agent, also after its answer; the step comes on stdin.', run: act('note', hostOf) },
			{ name: 'answer', audience: 'agent', summary: 'Answer a request, with the proof', usage: '<id>', about: 'For the receiving Agent; the answer with its proof comes on stdin. Until the request is done it can answer again, to correct its answer or add to it.', run: act('answer', hostOf) },
			{ name: 'reply', audience: 'agent', summary: 'Reply to a question', usage: '<id>', about: 'For the asking Agent; the reply comes on stdin.', run: act('reply', hostOf) },
			{ name: 'done', audience: 'agent', summary: 'Close a request once its proof is checked', usage: '<id>', about: 'For the asking Agent. A last word for the thread can come on stdin.', run: act('done', hostOf) },
			{ name: 'drop', audience: 'agent', summary: 'Drop a request, with the reason', usage: '<id> "<why>"', about: 'For either side. The reason stands behind the id, or comes on stdin.', run: act('drop', hostOf) },
			{
				name: 'nudge',
				audience: 'program',
				summary: 'Nudge each Agent that has not taken its request',
				usage: '[<id> [--here]]',
				about: 'It nudges each receiver that has not taken its thread for 5 minutes, or the one of <id> at once, and tells each conversation of this machine what the sync brought back on its requests.',
				options: [['--here', "after the user's yes: a request session on this machine goes on with a thread that one on another machine holds"]],
				run: (args, io) => nudge(args, io, hostOf),
			},
		],
	});
}

/** A worker session for work the user asked of this session, or with `--for` for that of a request. */
export function workerCommand(adapters: ReadonlyMap<string, Adapter>, hostOf: HostOf = agentHostOf, homeSyncOf?: HomeSyncOf): Command {
	const machine = { adapters, hostOf, homeSyncOf };
	return {
		name: 'worker',
		audience: 'agent',
		summary: 'Give work to a worker session, as a Task',
		usage: [
			'--branch <name> [--base <ref>] "<goal>" --done-when "<finish line>" [--kind <kind>]',
			'--name <name> "<goal>" --done-when "<finish line>" [--kind <kind>]',
			'--note <id> (--branch <name> [--base <ref>] | --name <name>) [--starter <session id>] [--json]',
			'--for <request> …',
			'--branch <name> | --name <name> --here',
		],
		about: "The worker runs in this Agent's repository. Its result waits in this session until the user's next prompt brings it. An orchestrator gets it as a prompt, and so does a worker, which leads its Task from the first part that it starts; a worker that is itself a part, or does the work of a request, starts none. With the close of its Task the worker's work is over: its session ends by itself, at the latest once the user has seen the result.",
		options: [
			['--branch', "a worktree of its own on that branch, from origin's default branch or --base"],
			['--name', 'work with no file of the repository as its result, such as research, a diagnosis or an install: no branch and no worktree; the session runs in the main checkout, changes no file there, and its result is the answer in the Task Record'],
			kindHelp,
			noteHelp,
			...hostHelp,
			['--for', 'the receiving Agent: the work of a request it took, with --branch or --name as above; its close reports in the thread. One that is answered and not done is taken again, and its asker waits for the next answer'],
			['--here', "after the user's yes: go on here with the open Task of a worker on another machine; with --for, also with a request that a session there holds"],
		],
		old: [{ name: 'worker' }, { name: 'request worker', run: (args, io) => threadWorkerOnce(args, io, machine) }],
		runsOff: true,
		run: (args, io) => giveWork(args, io, machine),
	};
}

/** An orchestrator session for work with several parts that the user asked of this session. */
export function orchestratorCommand(adapters: ReadonlyMap<string, Adapter>, hostOf: HostOf = agentHostOf, homeSyncOf?: HomeSyncOf): Command {
	return {
		name: 'orchestrator',
		audience: 'agent',
		summary: 'Give work with several parts to an orchestrator session',
		usage: [
			'--name <name> [--plan <path>] "<goal>" --done-when "<finish line>" [--kind <kind>]',
			'--note <id> --name <name> [--plan <path>] [--starter <session id>] [--json]',
			'--name <name> --here',
		],
		about: "For a session the user talks to. The parts are workers and requests, and the result waits in this session until the user's next prompt brings it. After a start that the host refused, the same command runs again with the same Task.",
		options: [kindHelp, noteHelp, ...hostHelp, ['--here', "after the user's yes: go on here with the open Task of an orchestrator on another machine"]],
		old: [{ name: 'orchestrator' }],
		runsOff: true,
		run: (args, io) => orchestrate(args, io, { adapters, hostOf, homeSyncOf }),
	};
}
