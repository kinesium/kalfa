// The agents Module's handlers (ADR 0005): at session start, the live threads of
// the session's Agent, so a nudge lost while the session host was down loses
// no request; a request session gets its own threads and its way of working,
// and a main session (or one with no role) learns that each thread has its own
// session, so it works none unless the user asks, and that it is the
// user's first interface, which gives its work to workers
// (src/core/delegation.ts); a main session also what it is refused
// (main-guard.ts), and which others of its Agent live (other-mains.ts). An
// orchestrator session gets its way of working and no list: its Task names its
// parts. The report of
// the Task close of a worker, in its thread with a nudge to the thread's own
// session, or to the session that started it, and of an orchestrator, and the
// word to the session host that the work of such a session is over; the results
// that wait for this session, with its prompt (results.ts); and the
// refusal of `kalfa agents request release` in an agent's shell, since the release of
// a request that waits past its chain's hops is the user's. A worker
// session gets no list, since its Task is its work; one with no branch is told
// again after each start how it works in a checkout that is not its own, and one
// that leads its Task that it does, with the state of its parts (leads.ts). A
// conversation is told what it is and gets the live threads that it asked.
import type { AgentHost, HostOf } from '../../src/core/agent-host.ts';
import { readRegistries, type Role, type TaskRole } from '../../src/core/agents.ts';
import { delegatesWork } from '../../src/core/delegation.ts';
import { KalfaError } from '../../src/core/errors.ts';
import { type ContextPart, cutList } from '../../src/core/context-fit.ts';
import type { EventOf, HandlerResult } from '../../src/core/events.ts';
import { type HostSession, hostSessionOf, sameSession } from '../../src/core/host-session.ts';
import type { Place } from '../../src/core/memory/homes.ts';
import { sessionContext } from '../../src/core/memory/session-layers.ts';
import { guidedNowLines, modeInWork } from '../../src/core/mode-in-work.ts';
import type { HandlerContext } from '../../src/core/modules.ts';
import { mainCheckout } from '../../src/core/private-dir.ts';
import { lineRecord, namedTask, ownTaskId } from '../../src/core/own-task.ts';
import { isConversation, ROLE_ENV } from '../../src/core/session-env.ts';
import { requestShortId, taskShortId } from '../../src/core/short-id.ts';
import { afterLines, afterOf } from '../../src/core/task-after.ts';
import { taskBranches, type TaskRecord } from '../../src/core/task-record.ts';
import { readRecord, taskProject } from '../../src/core/task-store.ts';
import type { WorkMode } from '../../src/core/work-mode.ts';
import { autonomousLines } from './autonomous.ts';
import { conversationLines, isAskedBy } from './conversation.ts';
import { heldSide, nextSide } from './elsewhere.ts';
import { deliverAll, recordDeliveries } from './nudge.ts';
import { hostAtStart, otherMainsPart } from './other-mains.ts';
import { waitingNotice } from './results.ts';
import { isLed, leaderStart } from './leads.ts';
import { isLive, isOn, noteStep, readThread, scanThreads, type Thread } from './threads.ts';
import { threadLine } from './view.ts';
import { closeNote, closeNudge, endOwnSession, NAMED_WORKER_LINE, reportResult } from './worker.ts';

/** How many threads the session start names; the rest are in kalfa agents request list. */
const SHOWN = 8;

/** The threads that wait for `agent`, in the order it acts on them. */
export function waitingFor(threads: readonly Thread[], agent: string): { take: Thread[]; work: Thread[]; check: Thread[]; operator: Thread[] } {
	const mine = (t: Thread) => t.to === agent || t.from.agent === agent;
	return {
		take: threads.filter((t) => t.to === agent && t.status === 'open' && !t.waits),
		work: threads.filter((t) => t.to === agent && t.status === 'taken' && !t.waits),
		check: threads.filter((t) => t.from.agent === agent && (t.status === 'question' || t.status === 'answered') && !t.waits),
		operator: threads.filter((t) => mine(t) && t.waits),
	};
}

/** What a main session is, now that each request thread has its own session; `hasOthers`: another one of the Agent lives beside it. */
export const mainSessionLine = (agent: string, hasOthers = false): string =>
	`This is ${hasOthers ? `one of Agent ${agent}'s main sessions, the user's ways` : `Agent ${agent}'s main session, the user's way`} in to the Agent. Each request thread gets its own request session, which takes and works it; take or work a thread here only when the user asks (the request skill says how).`;

/** How a session that gives its work away works: an Agent's main session, or one with no role, where the session host starts workers. */
export const DELEGATE_LINE =
	'This session is the user\'s first interface, so keep it free and do little work: answer what you know, research a little on the matter at hand, report on the work that goes on, keep memory, Tasks and requests. All else goes to a worker, whatever its kind (code, research, a plan, a design, an install): kalfa agents worker, in the user\'s words; the worker skill says how. Say which session has it and end your turn. A result starts no turn here: it waits, and the user\'s next prompt brings it as background. Act on their prompt first, then read the record, check its proof once at most, tell the user in a few lines, and start the next step only where it has their yes already, else ask.';

/** What a main session that gives its work away is refused (main-guard.ts), so that it does not try. */
export const GUARDED_LINE =
	'Refused here, for its subagents too: a change of a file in a repository, git commit, merge, rebase, cherry-pick, revert, am and push, and gh pr create and merge.';

/** How a request session works its thread; the request skill has the steps. */
export const requestSessionLine = (agent: string): string =>
	`This is a request session of Agent ${agent}: it works its side of one request thread, the one its first prompt names, and nothing else. As the receiver, take it at once; answer a small request yourself (a lookup, a decision, a change of a few steps), give a larger one to a worker session (kalfa agents worker --for), and note each step in the thread (kalfa agents request note). As the asker, answer the question or check the answer's proof. Once the thread is done or dropped, this session has no more work and ends by itself, at the latest when the user has seen how the request ended. The request skill says how.`;

/** How an orchestrator session works; the orchestrator skill has the steps. */
export const orchestratorSessionLine = (agent: string, mode?: WorkMode): string =>
	`This is an orchestrator session of Agent ${agent}: it holds one piece of the user's work with several parts together, its Task, and does nothing else. It starts the parts and acts on each result, and it changes no file itself: work of this Agent, a change or research, goes to a worker session (kalfa agents worker), and that of another one is a request to it (kalfa agents request new). Do not wait in a turn: each result, each answer and each question of a part comes as a prompt of its own. Its Task lists the parts with their state (kalfa planner task show --brief). ${mode ? '' : 'Ask the user in this session for what needs them. '}When the parts have ended, test the whole against the Done when line, then close the Task (kalfa planner task close): the close reports to the session that started this one, and this session then ends by itself, at the latest once the user has seen the result. The orchestrator skill says how.`;

/** The lead of the list in a session host with Agents: the list is for the user's view, since each thread has its own session. */
const HOSTED_LEAD = 'Each has its own request session, which gets each nudge; work one here only when the user asks.';

/** A list of threads as the part that gives way to the harness's cap. */
const threadsPart = (text: string): ContextPart => ({ kind: 'threads', text, what: 'the request threads', show: 'kalfa agents request list', shorten: (room) => cutList(text, room, 'kalfa agents request list') });

export const shortIdLine = (shortId: string): string => `The short id of this session is ${shortId}. The user can refer to it by that, and any agent finds it with kalfa agents find ${shortId}.`;

function ownTaskShortId({ project, env }: HandlerContext): string | undefined {
	const role = env[ROLE_ENV];
	if (!project || role === 'main' || role === 'request' || isConversation(env)) return undefined;
	const task = ownTaskId(project.root, env);
	const record = task && lineRecord({ repo: project.root, task }, env);
	return record && (role || record.header.status === 'open') ? taskShortId(taskProject(project.root, env), record.id) : undefined;
}

/** After these the brief of the Task loads by itself, and names its parts. */
const LOADS_BRIEF: ReadonlySet<string> = new Set(['compact', 'fork']);

/** How the open Task that this session does goes on, and what the session is told of that; a record that cannot be read says nothing. */
function ownWork({ project, env }: HandlerContext, role: TaskRole, source: string, hostOf: HostOf): { mode?: WorkMode; lines: string[] } {
	const id = project && ownTaskId(project.root, env);
	const record = id ? lineRecord({ repo: project.root, task: id }, env) : undefined;
	if (!project || record?.header.status !== 'open') return { lines: [] };
	const mode = modeInWork(record, taskProject(project.root, env), env);
	const leads = role === 'worker' && isLed(record);
	return { mode, lines: [...(leads ? leaderStart(record, project.root, LOADS_BRIEF.has(source), hostOf, env) : []), ...afterLines(afterOf(record), taskBranches(record.header).length > 0), ...autonomousLines(mode, role, leads), ...guidedNowLines(record, mode)] };
}

function requestSessionShortId(thread: Thread, env: NodeJS.ProcessEnv): string {
	const session = hostSessionOf(env);
	const isReceiver = [thread.taker, thread.sessions?.receiver].some((ref) => sameSession(ref, session));
	return requestShortId(thread.id, isReceiver ? 'receiver' : 'asker');
}

/** A request session: its line and the live threads it is on, so a session cleared or compacted still knows its thread. */
function requestSessionStart(name: string, threads: readonly Thread[], context: HandlerContext): HandlerResult {
	const own = threads.filter((t) => isLive(t) && isOn(t, hostSessionOf(context.env)));
	const line = (t: Thread) => threadLine(t, context.env);
	if (!own.length) {
		// The thread of this session can be one that the user went on with on another machine.
		const gone = threads.filter((t) => isLive(t) && heldSide(t, context.env));
		if (!gone.length) return { context: requestSessionLine(name) };
		const list = ['No live thread names this session. These are in work on another machine, so do not go on with one of them here, also when it was this session\'s:', ...gone.map(line)].join('\n');
		return { context: [requestSessionLine(name), list].join('\n'), gives: [threadsPart(list)] };
	}
	const list = ['The threads of this session (kalfa agents request show <id> reads one):', ...own.map(line)].join('\n');
	return { context: [requestSessionLine(name), ...own.map((thread) => shortIdLine(requestSessionShortId(thread, context.env))), list].join('\n'), gives: [threadsPart(list)] };
}

function conversationStart(context: HandlerContext, place: Place): HandlerResult {
	const { threads, problems } = scanThreads(place.reads);
	const own = threads.filter((thread) => isLive(thread) && isAskedBy(thread, hostSessionOf(context.env)));
	const lines = conversationLines(place);
	const notice = problems.length ? `kalfa: request threads left out: ${problems.join('; ')}` : undefined;
	if (!own.length) return { context: lines.join('\n'), notice };
	const [mine, theirs] = [own.filter((thread) => nextSide(thread) === 'asker'), own.filter((thread) => nextSide(thread) === 'receiver')];
	const listOf = (title: string, list: readonly Thread[]) => (list.length ? [`${title}:`, ...list.map((thread) => threadLine(thread, context.env))] : []);
	const list = ['The live requests of this conversation (kalfa agents request show <id> reads one):', ...listOf('for this conversation to reply to or to check', mine), ...listOf('in work at the other Agent', theirs)].join('\n');
	return { context: [...lines, list].join('\n'), gives: [threadsPart(list)], notice };
}

export const sessionStartHandler = (hostOf: HostOf) => (event: EventOf<'session.start'>, context: HandlerContext): HandlerResult | undefined => {
	if (event.subagent) return undefined;
	const shortId = ownTaskShortId(context);
	const host = hostAtStart(hostOf, context.env);
	const started = agentStart(context, host, event.source);
	const result = shortId ? { ...started, context: [shortIdLine(shortId), started?.context].filter(Boolean).join('\n') } : started;
	const waiting = waitingNotice(context.env, host);
	return waiting ? { ...result, notice: [result?.notice, waiting].filter(Boolean).join('\n') } : result;
};

/** What the session start says by the session's role: its way of working, and the threads it works or lists. */
function agentStart(context: HandlerContext, hostOf: HostOf, source: string): HandlerResult | undefined {
	const { agent, place } = sessionContext(context.env, context.project);
	if (isConversation(context.env)) return conversationStart(context, place);
	if (!agent) return undefined;
	const name = agent.agent.name;
	if (agent.role === 'worker' || agent.role === 'orchestrator') {
		const own = ownWork(context, agent.role, source, hostOf);
		const lines = [...(agent.role === 'orchestrator' ? [orchestratorSessionLine(name, own.mode)] : namedTask(context.env) ? [NAMED_WORKER_LINE] : []), ...own.lines];
		return lines.length ? { context: lines.join('\n') } : undefined;
	}
	const scan = scanThreads(place.reads);
	// The other home can have an Agent of the same name; its threads are not this one's.
	const own = scan.threads.filter((thread) => thread.home === agent.agent.home);
	if (agent.role === 'request') return requestSessionStart(name, own, context);
	const others = agent.role === 'main' ? otherMainsPart(name, context.env, hostOf) : undefined;
	const isMain = agent.role === 'main';
	const lead = [...(isMain ? [mainSessionLine(name, !!others)] : []), ...(delegatesWork(context, hostOf) ? [DELEGATE_LINE, ...(isMain ? [GUARDED_LINE] : [])] : []), ...(others ? [others.text] : [])];
	const gives = others ? [others] : [];
	// Without a host that starts request sessions (Herdr), this list is the delivery.
	const hosted = !!hostOf(context.env);
	const groups = waitingFor(own, name);
	const parts: [string, Thread[]][] = [
		[hosted ? 'not taken yet (kalfa agents request nudge sends again to its request session)' : 'to take at once (kalfa agents request take <id>)', groups.take],
		[`taken, in work or waiting for a reply`, groups.work],
		[`asked by Agent ${name}, waiting for its reply or its check of the answer`, groups.check],
		[`waiting for the user`, groups.operator],
	];
	const total = parts.reduce((n, [, list]) => n + list.length, 0);
	const left = scan.problems.length ? `kalfa: request threads left out: ${scan.problems.join('; ')}` : undefined;
	if (!total) return lead.length || left ? { ...(lead.length && { context: lead.join('\n') }), ...(gives.length && { gives }), ...(left && { notice: left }) } : undefined;
	let shown = 0;
	const lines = [`Request threads of Agent ${name} (the request skill says how to work them; kalfa agents request show <id> reads one):`, ...(hosted ? [HOSTED_LEAD] : [])];
	for (const [title, list] of parts) {
		if (!list.length) continue;
		lines.push(`${title}:`);
		for (const thread of list) if (shown++ < SHOWN) lines.push(threadLine(thread, context.env));
	}
	if (shown > SHOWN) lines.push(`and ${shown - SHOWN} more: kalfa agents request list`);
	const notice = [`kalfa: requests: ${groups.take.length} for Agent ${name} to take, ${total} live`, left].filter(Boolean).join('\n');
	const list = lines.join('\n');
	return { context: [...lead, list].join('\n'), gives: [...gives, threadsPart(list)], notice };
}

/** What a Task close needs to report: the Task, its root, and the session that closes it. */
interface Closing {
	record: TaskRecord;
	root: string;
	agent: string | undefined;
	/** The homes it reads. */
	homes: readonly string[];
	context: HandlerContext;
	host: AgentHost | undefined;
}

/** The report of a Task close: what the session reads, and whether the result is kept where its source looks for it. */
interface Report extends HandlerResult {
	reported: boolean;
}

/**
 * Notes the result in the thread the Task does the work of, and nudges the
 * thread's own session. A done thread has none any more, so its result goes to
 * the Agent's main sessions.
 */
async function reportInThread(id: string, closing: Closing): Promise<Report> {
	const { record, root, agent, homes, context, host } = closing;
	try {
		const thread = readThread(homes, id);
		if (agent !== thread.to) {
			return { reported: false, notice: `kalfa agents: Task ${record.id} does the work of '${id}', which Agent ${thread.to} received; this session is ${agent ? `Agent ${agent}'s` : 'no Agent\'s'}, so its close is not reported there` };
		}
		const next = noteStep(thread.home, id, { by: agent, at: new Date().toISOString(), text: closeNote(record, root) }, `Task ${record.id} closed`);
		const noted = `Task ${record.id}'s close is noted in request thread ${id}.`;
		if (next.status === 'done') {
			const report = reportToSession(undefined, closing) ?? { reported: true };
			return { ...report, context: [noted, report.context].filter(Boolean).join('\n') };
		}
		const deliveries = await deliverAll([closeNudge(next, record, root)], { host, agents: readRegistries(homes), env: context.env });
		const { lines } = recordDeliveries(next, deliveries, false, new Date().toISOString(), context.env);
		// A thread still in work is found without the nudge; in an answered one the receiver has no next step to look for.
		const reported = next.status !== 'answered' || deliveries.some((d) => d.how !== 'none');
		return { reported, context: [noted, ...lines].join('\n') };
	} catch (error) {
		if (!(error instanceof KalfaError)) throw error;
		return { reported: false, notice: `kalfa agents: the close of Task ${record.id} is not noted in request thread ${id}: ${error.message}` };
	}
}

/** Brings the result to the session that started the Task's worker or orchestrator, or with none to the Agent's main sessions; a session that closes the Task itself needs no report. */
function reportToSession(starter: HostSession | undefined, { record, root, agent, context, host }: Closing): Report | undefined {
	if (!agent || sameSession(hostSessionOf(context.env), starter)) return undefined;
	const result = reportResult(record, starter, agent, root, host, context.env);
	if (!result) return undefined;
	const { reached, line } = result;
	return reached ? { reported: true, context: line } : { reported: false, notice: `kalfa agents: ${line}` };
}

/** Whether the session with the role `role` was started for the Task alone, so it ends with it: a worker, and an orchestrator with its own Task, not when it closes the one of a worker that stopped. */
function endsWithTask(role: Role | undefined, { record, root, context: { env } }: Closing): role is 'worker' | 'orchestrator' {
	if (role !== 'orchestrator') return role === 'worker';
	const own = namedTask(env);
	return own?.record.id === record.id && own.repo === mainCheckout(root);
}

/**
 * The close of the Task of a worker or an orchestrator: its result goes to the
 * thread or the session the work is for, and then the host hears that the work of
 * this session is over, whether the Done when holds or not. The result is left
 * first, so the report is there when the host looks for it. Nothing is said of a
 * session whose result reached no one: there is no report to see, so it stays open.
 */
export const taskCloseHandler = (hostOf: HostOf) => async (event: EventOf<'task.close'>, context: HandlerContext): Promise<HandlerResult | undefined> => {
	if (!context.project) return undefined;
	const root = context.project.root;
	const record = readRecord(root, event.task, context.env);
	if (!record) return undefined;
	const { thread, starter } = record.header;
	if (!thread && !starter) return undefined;
	const { agent, place } = sessionContext(context.env, context.project);
	const closing: Closing = { record, root, agent: agent?.agent.name, homes: place.reads, context, host: hostOf(context.env) };
	const report = thread ? await reportInThread(thread, closing) : reportToSession(starter, closing);
	if (!report) return undefined;
	const { reported, ...result } = report;
	const role = agent?.role;
	const ends = reported && endsWithTask(role, closing) ? endOwnSession(role, record, hostSessionOf(context.env), closing.host) : undefined;
	return ends ? { ...result, context: [result.context, ends].filter(Boolean).join('\n') } : result;
};

const RELEASE = /\brequest\s+release\b/;

/** The release of a request is the user's, so an agent's shell is refused it. */
export function refuseRelease({ command }: EventOf<'command.before'>): HandlerResult | undefined {
	if (!RELEASE.test(command)) return undefined;
	return {
		block:
			'kalfa agents refused: kalfa agents request release is the user\'s. A request that waits past its chain\'s hops waits for the user; tell the user its id. A text that only names the command goes in a file (Write tool), not on the command line.',
	};
}
