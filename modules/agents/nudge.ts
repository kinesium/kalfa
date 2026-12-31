// The nudge of a request thread (ADR 0005, amended 2026-12-11): a one-line
// prompt typed into a session of the other side, which names the thread; the
// thread itself is the record. Each thread has sessions of its own: a nudge
// goes to the session on the thread for its side (the asking session or the
// session that took it, then the request session kalfa started for that
// side), also when it sleeps, and when none of them lives it starts a new request
// session in the Agent's store and writes it in the thread. One that the host made
// for an earlier nudge and answered too late comes before a new one
// (request-start.ts), and so does one that another nudge started while this one
// waited for its turn: the thread is read again then. One whose own work is
// over (work-over.ts) counts as one that has ended. A session the user talks to is
// passed over, also when it asked or took the thread: the request session
// goes on with its side, and only the end of the thread is left for it, which the
// user's next prompt brings (results.ts). So a request never
// lands in a session that works on other work, a main session of the Agent
// included. A side that a session on another machine holds stays with it (ADR
// 0004): nothing starts for it here, and the thread, which travels, tells it
// what happened. A request session for a thread that nobody took starts on the
// machine in use alone (elsewhere.ts): where the user is not, the thread waits,
// and `kalfa agents request nudge`, which booster runs on every machine, starts it on
// the one where the user types next. A nudge that reaches no one loses nothing: the session start of the
// Agent lists its threads, and `kalfa agents request nudge` sends again to a receiver
// that has not taken its thread. A conversation that asked gets no nudge: what
// comes back is a result for it (conversation.ts). When the thread is done or
// dropped, the session host hears that the work of its request sessions is over,
// and ends them once the user has seen the report.
import { type Agent, agentNamed } from '../../src/core/agents.ts';
import { type AgentHost, endSession } from '../../src/core/agent-host.ts';
import { KalfaError } from '../../src/core/errors.ts';
import { type HostSession, isElsewhere, sameSession, sessionWords } from '../../src/core/host-session.ts';
import { oneLine } from '../../src/core/one-line.ts';
import { nextSide, waitsElsewhere } from './elsewhere.ts';
import { ownsParts, requestPartLine } from './owner.ts';
import { aloneForAgent, endMark, isAsked, startRequest, takeLate, withLate } from './request-start.ts';
import { isActor, leaveFor, liveSession, receiverOf, takesPrompts } from './results.ts';
import { MAIN_STARTER } from './start.ts';
import { askerWords, isFromConversation, isLive, readThread, type SessionRef, type Thread, type Verb, writeReached } from './threads.ts';
import { isWorkOver } from './work-over.ts';

/** How long a receiver may leave its thread untaken before `kalfa agents request nudge` sends again. */
export const RENUDGE_MS = 5 * 60_000;
/** The same for a thread that no nudge reached yet, where another machine is known: it can wait for the user to come to this one. Long enough that the nudge of the command that wrote it is over. */
const FIRST_NUDGE_MS = 60_000;

/** The side of a thread that a nudge goes to. */
export type NudgeSide = 'asker' | 'receiver';

export interface Nudge {
	agent: string;
	/** The id of the thread. */
	thread: string;
	/** The home of the thread, whose registry names the Agent. */
	home: string;
	side: NudgeSide;
	/** The sessions on the thread for its side when the nudge was made, tried in order. */
	sessions: (SessionRef | undefined)[];
	/** The user goes on here with a side that a session on another machine held, so none of `sessions` gets it. */
	goesOn?: boolean;
	/** Whether a new request session starts when none of them lives. */
	start: boolean;
	/** Whether the session start of its Agent lists the thread: the next step is this side's. */
	listed: boolean;
	/** It asks the receiver to take the thread, so a new session for it starts on the machine in use alone. */
	take?: boolean;
	/** The session that asked, for the receiver: where that one leads work of its own, the request is a part of it. */
	asker?: SessionRef;
	text: string;
}

const sessionsOn = ({ from, taker, sessions }: Thread, side: NudgeSide): Nudge['sessions'] => (side === 'asker' ? [from.session, sessions?.asker] : [taker, sessions?.receiver]);

/** The nudge of `text` to one side of `thread`. */
export const nudgeTo = (thread: Thread, side: NudgeSide, text: string, start = true): Nudge => ({
	agent: side === 'asker' ? thread.from.agent : thread.to,
	thread: thread.id,
	home: thread.home,
	side,
	sessions: sessionsOn(thread, side),
	start,
	listed: isLive(thread) && nextSide(thread) === side,
	...(side === 'receiver' && thread.from.session && { asker: thread.from.session }),
	text,
});

const show = (id: string) => `kalfa agents request show ${id}`;

/** The prompt that tells the receiver of a new (or released) thread to take it. */
export const takeText = (t: Thread): string => `kalfa request ${t.id}: ${askerWords(t)} asks Agent ${t.to}: "${t.summary}". Read it (${show(t.id)}), then take it at once: kalfa agents request take ${t.id}.`;

/** The nudge that asks the receiver of `thread` to take it; also where the user is not, when they ask for it there (`here`). */
export const takeNudge = (thread: Thread, here = false): Nudge => ({ ...nudgeTo(thread, 'receiver', takeText(thread)), take: !here });

/** The nudge that starts a request session here for the side of `thread` that a session on another machine held, after the user's yes. */
export function goOnNudge(thread: Thread, side: NudgeSide): Nudge {
	const work = side === 'asker' ? `as the asking Agent ${thread.from.agent}: answer the question, or check the answer's proof` : thread.taker ? `as the receiving Agent ${thread.to}: go on with its work` : `as the receiving Agent ${thread.to}: take it at once (kalfa agents request take ${thread.id})`;
	const text = `kalfa request ${thread.id}: this session goes on here with the thread "${thread.summary}", which a session on another machine had. Read it (${show(thread.id)}), then work it ${work}.`;
	return { ...nudgeTo(thread, side, text), goesOn: true };
}

const TEXTS: Partial<Record<Verb, (t: Thread, by: string) => string>> = {
	request: takeText,
	release: takeText,
	ask: (t) => `kalfa request ${t.id}: Agent ${t.to} asks a question about "${t.summary}". Read it (${show(t.id)}), then answer it: kalfa agents request reply ${t.id}.`,
	reply: (t) => `kalfa request ${t.id}: ${isFromConversation(t) ? 'the conversation that asked' : askerWords(t)} replied about "${t.summary}". Read it: ${show(t.id)}.`,
	answer: (t) => `kalfa request ${t.id}: Agent ${t.to} answered "${t.summary}". Check its proof (${show(t.id)}), then kalfa agents request done ${t.id}, or reply.`,
	drop: (t, by) => `kalfa request ${t.id}: ${by === 'operator' ? 'the user' : by === t.from.agent && isFromConversation(t) ? 'the conversation that asked' : `Agent ${by}`} dropped "${t.summary}"; stop its work. Why: ${show(t.id)}.`,
};

/** Who hears of `verb` on `thread` (the thread after it), and what they read. */
export function nudgesOf(thread: Thread, verb: Verb, side: 'asker' | 'receiver' | 'operator', before?: Thread): Nudge[] {
	const text = TEXTS[verb]?.(thread, thread.messages.at(-1)?.by ?? side);
	if (!text || thread.waits) return [];
	const receiver = nudgeTo(thread, 'receiver', text);
	const asker = isFromConversation(thread) ? [] : [nudgeTo(thread, 'asker', text, verb !== 'drop')];
	switch (verb) {
		case 'request':
		case 'release':
			return [takeNudge(thread)];
		case 'reply':
			return [receiver];
		case 'ask':
		case 'answer':
			return asker;
		case 'drop': {
			// No session is started only to stop: the drop reaches a live one. A
			// receiver that never saw a waiting thread has nothing to stop.
			const receiver = before?.waits ? [] : [nudgeTo(thread, 'receiver', text, false)];
			if (side === 'asker') return receiver;
			if (side === 'receiver') return asker;
			return [...receiver, ...asker];
		}
		default:
			return [];
	}
}

/** What a delivery needs from the machine. */
export interface DeliveryDeps {
	host: AgentHost | undefined;
	agents: readonly Agent[];
	env: NodeJS.ProcessEnv;
}

type Reached =
	| { agent: string; side: NudgeSide; how: 'session'; id: string }
	| { agent: string; side: NudgeSide; how: 'beside'; id: string }
	| { agent: string; side: NudgeSide; how: 'started'; session: HostSession }
	| { agent: string; side: NudgeSide; how: 'late'; session: HostSession };
export type Delivery = Reached | { agent: string; side: NudgeSide; how: 'none'; why: string };

/** Why nothing is started or typed here for a side that the session `ref`, of another machine, holds. */
const heldThere = (ref: SessionRef): string => `${sessionWords(ref)} holds its side of the thread, which goes on there`;

const keptWords = ({ listed }: Nudge): string => (listed ? 'its session start lists the thread' : 'the thread holds it');

/** The folder in which a new request session for the nudge starts, or why none starts. */
function placeToStart(nudge: Nudge, host: AgentHost, { agents, env }: DeliveryDeps): { dir: string } | { why: string } {
	const { agent: name } = nudge;
	if (!nudge.start) return { why: 'no session that takes a nudge is on the thread, so none has work to stop' };
	const waits = nudge.take && waitsElsewhere(env);
	if (waits) return { why: waits };
	const agent = agentNamed(agents, name, nudge.home);
	if (!agent) return { why: `no Agent ${name} in the registry` };
	if (!agent.store) return { why: `Agent ${name} has no store to start a request session in; ${keptWords(nudge)}` };
	const dir = host.folderOf(agent.store);
	return dir ? { dir } : { why: `its store ${agent.store} is not in ${host.name}'s Project list; ${keptWords(nudge)}` };
}

/** Types the nudge into a live session on the thread that still has work and that the user does not talk to, or into one that the host made too late for an earlier nudge or that another nudge started meanwhile, or starts a request session for it in the Agent's store. */
async function deliver(nudge: Nudge, deps: DeliveryDeps): Promise<Delivery> {
	const { host, env } = deps;
	const { agent: name, side, text } = nudge;
	const none = (why: string): Delivery => ({ agent: name, side, how: 'none', why });
	if (!host) return none(`no session host with Agents, such as booster or Casterm, on this machine; ${keptWords(nudge)}`);
	const live = host.sessions();
	const workingOf = (refs: Nudge['sessions'], sessions = live) => refs.map((ref) => liveSession(sessions, host, ref, env)).find((session) => session && takesPrompts(session, env) && !isWorkOver(session, host, env, nudge.thread));
	const typedInto = (id: string): Delivery => {
		host.prompt(id, text);
		return { agent: name, side, how: 'session', id };
	};
	const tried = nudge.goesOn ? [] : nudge.sessions;
	const own = workingOf(tried);
	if (own) return typedInto(own.id);
	const away = tried.find((ref) => isElsewhere(ref, env));
	if (away) return none(heldThere(away));
	const place = placeToStart(nudge, host, deps);
	if ('why' in place && !isAsked(nudge, env)) return none(place.why);
	return aloneForAgent(nudge, env, async () => {
		const late = await takeLate(nudge, host, env);
		if (late) {
			// Its first prompt was the same request to take the thread.
			if (!nudge.take) host.prompt(late.id, text);
			return { agent: name, side, how: 'late', session: late };
		}
		// Only after takeLate: a mark is gone once the thread names its session, so one of the two says it.
		const now = readThread([nudge.home], nudge.thread);
		const since = sessionsOn(now, side).filter((ref) => ref && !nudge.sessions.some((known) => sameSession(known, ref)));
		const beside = workingOf(since, host.sessions());
		if (beside) return nudge.take || nudge.goesOn ? { agent: name, side, how: 'beside', id: beside.id } : typedInto(beside.id);
		const moved = since.find((ref) => isElsewhere(ref, env));
		if (moved) return none(heldThere(moved));
		if ('why' in place) return none(place.why);
		if (!isLive(now)) return none(`the thread is ${now.status} now`);
		const isPart = ownsParts(liveSession(live, host, nudge.asker, env)?.role);
		return { agent: name, side, how: 'started', session: startRequest(nudge, place.dir, isPart ? `${text} ${requestPartLine(nudge.thread)}` : text, host, env) };
	});
}

/** Delivers each nudge; a host that fails is a Delivery with its reason, never a failed command, since the thread is already written. */
export async function deliverAll(nudges: readonly Nudge[], deps: DeliveryDeps): Promise<Delivery[]> {
	const deliveries: Delivery[] = [];
	for (const nudge of nudges) {
		deliveries.push(await deliver(nudge, deps).catch((error: Error): Delivery => ({ agent: nudge.agent, side: nudge.side, how: 'none', why: error.message })));
	}
	return deliveries;
}

export function deliveryLine(d: Delivery): string {
	switch (d.how) {
		case 'session':
			return `nudged Agent ${d.agent} in session ${d.id}, the one on the thread`;
		case 'beside':
			return `session ${d.id} of Agent ${d.agent} is on the thread now, by another nudge at the same time: no second one was started`;
		case 'started':
			return `started request session ${d.session.id} of Agent ${d.agent} for the thread, with the nudge`;
		case 'late':
			return `request session ${d.session.id} of Agent ${d.agent} came late, from an earlier nudge: the thread names it now, and no second one was started`;
		case 'none':
			return `no nudge to Agent ${d.agent}: ${d.why}`;
	}
}

/**
 * Writes what the deliveries changed in `thread`: the request session started
 * for a side, and, for a nudge to take it (`take`), the time it reached the
 * receiver. A delivery takes seconds, and the session it reached can act at
 * once, so the change goes into the thread as it is now. Returns the thread as
 * written, the same one when nothing changed, and a line for each delivery. A
 * refused write is one line more and no error, since the nudges are sent.
 *
 * With the write of a session that came late (request-start.ts) it is the one that a
 * session outside every repository makes in the Shared home: the session host runs
 * `kalfa agents request nudge` there for the threads of every home, and the two
 * marks hold no text.
 */
export function recordDeliveries(thread: Thread, deliveries: readonly Delivery[], take: boolean, at: string, env: NodeJS.ProcessEnv): { thread: Thread; lines: string[] } {
	const lines = deliveries.map(deliveryLine);
	const started = deliveries.filter((d) => d.how === 'started');
	const reached = take && deliveries.some((d) => d.side === 'receiver' && d.how !== 'none');
	if (!started.length && !reached) return { thread, lines };
	const agents = [...new Set(deliveries.filter((d) => d.how !== 'none').map((d) => d.agent))];
	try {
		const sessions = Object.fromEntries(started.map((d) => [d.side, d.session]));
		const written = writeReached(thread, { ...(started.length && { sessions }), ...(reached && { nudged: at }) }, `request nudged ${thread.id} (${agents.join(', ')})`);
		for (const { agent, side } of started) endMark({ agent, home: thread.home, thread: thread.id, side }, env);
		return { thread: written, lines };
	} catch (error) {
		if (!(error instanceof KalfaError)) throw error;
		return { thread, lines: [...lines, `the thread does not note this: ${error.message}`] };
	}
}

/** The most characters of a thread's summary in a result. */
const SUMMARY_MAX = 200;

/** How a thread that ended reads to a session on it (`text`), and to the user in the notice of it (`line`). */
function endOf(thread: Thread, side: NudgeSide): { text: string; line: string } {
	const taker = thread.taker?.id === MAIN_STARTER ? 'this Agent' : 'this session';
	const [what, other] = side === 'asker' ? [`of this Agent to Agent ${thread.to}`, `to Agent ${thread.to}`] : [`from ${askerWords(thread)}, which ${taker} took,`, `from ${askerWords(thread)}`];
	const by = thread.messages.at(-1)?.by;
	const how = thread.status === 'done' ? 'is done, its answer checked' : `was dropped by ${by === 'operator' ? 'the user' : by === thread.from.agent ? askerWords(thread) : `Agent ${by}`}${side === 'receiver' ? ', so its work stops' : ''}`;
	const summary = oneLine(thread.summary, SUMMARY_MAX);
	return {
		text: [`Request ${thread.id} ${what} ${how}: ${summary}`, `  The thread: ${show(thread.id)}`].join('\n'),
		line: `Request ${thread.id} ${other} ${how}: ${summary}`,
	};
}

/** Where the end of a thread is for one side, in words; none where a nudge reaches that side, or where its session ended the thread itself. */
function leaveEnd(thread: Thread, side: NudgeSide, actor: SessionRef | undefined, { host, env }: DeliveryDeps): string | undefined {
	const [asked, agent] = side === 'asker' ? [thread.from.session, thread.from.agent] : [thread.taker, thread.to];
	// Asked and ended outside the session host: whoever ends it there knows it.
	if (!asked && !actor) return undefined;
	if (sameSession(asked, actor)) return undefined;
	if (asked && isElsewhere(asked, env)) return `the thread tells ${sessionWords(asked)} that it ended; nothing is sent there from this machine`;
	const receiver = receiverOf(asked, agent, host, env);
	const { sessions } = receiver;
	// Only the session that took the thread has work to stop. A main session of its Agent has none, but for a thread that came from another machine, whose work goes on in their name.
	if (side === 'receiver' && asked?.id !== MAIN_STARTER && !sessions.some(({ id }) => id === asked?.id)) return undefined;
	if (isActor(receiver, actor, host, env) || sessions.some((session) => takesPrompts(session, env))) return undefined;
	return `the end of '${thread.id}' waits for ${leaveFor({ asked, agent, ...endOf(thread, side) }, receiver, host, env)}`;
}

/**
 * Leaves the end of `thread` (done or dropped) for the sessions on it that no
 * nudge reaches: the one that asked, or its Agent's main sessions when that one
 * has ended; and on a drop the one that took it. Returns a line for each. With
 * no session host there is no such session, and `actor`, the session that ends
 * the thread, knows it already.
 */
export function leaveEnds(thread: Thread, actor: SessionRef | undefined, deps: DeliveryDeps): string[] {
	if (!deps.host) return [];
	const sides: NudgeSide[] = [...(isFromConversation(thread) ? [] : (['asker'] as const)), ...(thread.status === 'dropped' ? (['receiver'] as const) : [])];
	try {
		return sides.flatMap((side) => leaveEnd(thread, side, actor, deps) ?? []);
	} catch (error) {
		return [`the end of '${thread.id}' reached no session (${(error as Error).message}); the thread holds it`];
	}
}

/**
 * Tells the host that the work of the request sessions kalfa started for a thread
 * that ended (done or dropped) is over. None ends before its turn has, so the
 * session that ends the thread may be one of them. The host here is not told of
 * one on another machine, nor of a session it lists with another role: the asking
 * session and the main session go on.
 */
export async function closeSessions(thread: Thread, host: AgentHost | undefined, env: NodeJS.ProcessEnv): Promise<string[]> {
	if (!host) return [];
	try {
		const { sessions } = await withLate(thread, host, env);
		const refs = [sessions?.asker, sessions?.receiver].filter((ref): ref is SessionRef => ref?.host === host.name && !isElsewhere(ref, env));
		if (!refs.length) return [];
		const live = host.sessions();
		const ids = [...new Set(refs.map((ref) => ref.id))].filter((id) => live.some((s) => s.id === id && s.role === 'request'));
		return ids.map((id) => endRequestSession(id, thread, host));
	} catch (error) {
		return [`the request sessions of '${thread.id}' stay open: ${(error as Error).message}`];
	}
}

function endRequestSession(id: string, thread: Thread, host: AgentHost): string {
	try {
		endSession(host, id, { request: thread.id });
		return `request session ${id} ends by itself, at the latest once the user has seen how the request ended`;
	} catch (error) {
		return `request session ${id} stays open: ${(error as Error).message}`;
	}
}

/** Whether a receiver that has not taken `thread` is due another nudge at `now`. `hasOthers`: whether another machine is known here; it is asked only where that decides. */
export function renudgeDue(thread: Thread, now: number, hasOthers: () => boolean): boolean {
	if (thread.status !== 'open' || thread.waits) return false;
	const waited = now - Date.parse(thread.nudged ?? thread.created);
	return waited >= RENUDGE_MS || (!thread.nudged && waited >= FIRST_NUDGE_MS && hasOthers());
}
