// What ended while the user did not look, for a session they talk to (ADR
// 0005, amended 2026-12-30): the closed Task of a worker or an orchestrator, the
// end of a request thread, and what comes back on the requests of a
// conversation. It starts no turn there: each is left for the session
// (src/core/waiting-results.ts), and the user's next prompt brings it once, as
// background. A result is for the session that started the work; when that one
// does not live, or its own work is over (work-over.ts), it is for the Agent's
// main session, the one that lives or the next one that starts. booster keeps a
// session's id when its core starts again, and a /clear does not change it. One on another machine (ADR 0004) has
// not ended: nothing is left for it, since nobody here would bring it, and the
// Task Record or the thread, which travels, holds the result for it.
//
// Who gets a result is decided when the prompt comes, so a session that ends
// after the result was left loses none. The host is told of each one, so the
// user learns of it with no window open; booster works out who gets it by the
// same rule.
//
// From 2026-12-13 to 2026-12-30 kalfa had the host type a prompt for each
// result, and one can still wait in the host's queue. It brings its result, or,
// when a prompt before it did, it is stopped and starts no turn. It is not
// blocked: Claude Code puts the text of a blocked prompt back into the input,
// where it is unsent text to booster, which then types no other prompt that
// waits (seen live on 2026-12-13).
//
// Only a prompt brings a result, never the session start: what a session start
// gives is gone when a /clear or a core restart comes before the first turn,
// and the session report leaves little room under the harness's cap. The start
// tells the user that results wait. A notification brings none either,
// since nobody may be there to read the report. A result is removed once the
// harness has the hook's output, so one whose prompt was held, or that did not
// fit, comes with the next prompt.
import type { AgentHost, HostAgentSession, HostOf } from '../../src/core/agent-host.ts';
import { isOperatorHostSession } from '../../src/core/delegation.ts';
import type { Background, CoreEvent, HandlerResult } from '../../src/core/events.ts';
import { type HostSession, hostSessionOf, isElsewhere, sameSession, sessionHere } from '../../src/core/host-session.ts';
import type { HandlerContext } from '../../src/core/modules.ts';
import { isNotification } from '../../src/core/notification.ts';
import { AGENT_ENV, CONVERSATION, isConversation, ROLE_ENV } from '../../src/core/session-env.ts';
import { leaveResult, removeResults, resultOfPrompt, type WaitingResult, waitingResults } from '../../src/core/waiting-results.ts';
import { isWorkOver } from './work-over.ts';

const plural = (n: number) => (n === 1 ? '1 result' : `${n} results`);

/** The live session of `host` that `ref` names. In a shell no agent listens, so it counts as none, and so does one of another machine, which `host` does not know. */
export const liveSession = (sessions: readonly HostAgentSession[], host: AgentHost, ref: HostSession | undefined, env: NodeJS.ProcessEnv): HostAgentSession | undefined =>
	ref?.host === host.name && !isElsewhere(ref, env) ? sessions.find((s) => s.id === ref.id && !s.shell) : undefined;

const NO_HOST = 'no session host with Agents, such as booster or Casterm, on this machine';

/** Who gets a result now: a live session, none, or why the host cannot say. */
export interface Receiver {
	session?: HostAgentSession;
	failed?: string;
	/** The session it was for lives, and its own work is over. */
	isOver?: boolean;
}

/** The one a result for `asked`, a session of this machine, goes to: that session while it has work, else the main session of `agent`; none when neither lives. */
export function receiverOf(asked: HostSession | undefined, agent: string, host: AgentHost | undefined, env: NodeJS.ProcessEnv): Receiver {
	if (!host) return { failed: NO_HOST };
	try {
		const sessions = host.sessions();
		const own = liveSession(sessions, host, asked, env);
		if (own && !isWorkOver(own, host, env)) return { session: own };
		return { session: sessions.find((s) => !s.shell && s.agent === agent && s.role === 'main'), ...(own && { isOver: true }) };
	} catch (error) {
		return { failed: (error as Error).message };
	}
}

const NEXT_PROMPT = 'its next prompt brings it';

/** For whom a result for `asked` waits, in words. */
function waitsFor(asked: HostSession | undefined, agent: string, { session, failed, isOver }: Receiver): string {
	const main = `the main session of Agent ${agent}`;
	if (failed) return `${asked ? `session ${asked.id}, or ${main} once that one has ended` : main}: ${NEXT_PROMPT} (${failed})`;
	if (session && session.id === asked?.id) return `session ${session.id}: ${NEXT_PROMPT}`;
	const why = asked ? (isOver ? ` (the work of session ${asked.id} is over)` : ` (no agent lives in session ${asked.id})`) : '';
	return session ? `session ${session.id}, ${main}${why}: ${NEXT_PROMPT}` : `the next main session of Agent ${agent}, since none lives now${why}: its first prompt brings it`;
}

/** A result to leave: what it says, and whom it is for. */
export interface Left {
	asked: HostSession | undefined;
	agent: string;
	/** What the session reads. */
	text: string;
	/** What ended and how, then the rest, in one short line: the host's notice shows only its start. */
	line: string;
}

/** Tells the host of a result that was left, under the Agent and the session it is kept for; returns why the user gets no notice. */
export function noticeFailure({ asked, agent, line }: Left, host: AgentHost | undefined): string | undefined {
	if (!host) return NO_HOST;
	try {
		host.resultWaits(agent === CONVERSATION ? undefined : agent, asked?.host === host.name ? asked.id : undefined, line);
		return undefined;
	} catch (error) {
		return (error as Error).message;
	}
}

/**
 * Leaves a result, then tells the host that it waits; returns for whom. A host
 * that could not be asked or told is no failure: the result is kept by then,
 * and who gets it is decided when a prompt comes. A session whose work is over is
 * not named, since the host still lists it and would tell the user there.
 */
export function leaveFor(left: Left, receiver: Receiver, host: AgentHost | undefined, env: NodeJS.ProcessEnv): string {
	const { asked, agent, text } = left;
	const session = receiver.isOver ? undefined : asked;
	leaveResult(env, { agent, session, text });
	const failure = noticeFailure({ ...left, asked: session }, host);
	const whom = waitsFor(asked, agent, receiver);
	if (!failure) return whom;
	// A host that could not be asked has its reason in `whom` already.
	return `${whom}; the user gets no notice of it${receiver.failed ? '' : ` (${failure})`}`;
}

/** Whether `actor`, the session that ends the work, is the one that would get its result: it knows it already. */
export const isActor = ({ session }: Receiver, actor: HostSession | undefined, host: AgentHost | undefined, env: NodeJS.ProcessEnv): boolean => !!host && !!session && sameSession(sessionHere(host.name, session.id, env), actor);

/** Whether `session` gets nudges and results as prompts, with nothing left for it: it goes on by itself, since the user does not talk to it, and an agent listens there. */
export const takesPrompts = (session: HostAgentSession, env: NodeJS.ProcessEnv): boolean => !session.shell && !isOperatorHostSession(session, env);

/** Whether each result's session lives and has work; when the host cannot say, each counts as live, so its results stay for it. Results lie in this machine's cache, and each waits for a session of this machine. */
function liveCheck(host: AgentHost | undefined, env: NodeJS.ProcessEnv): (result: WaitingResult) => boolean {
	if (!host) return () => true;
	try {
		const sessions = host.sessions();
		return ({ session }) => {
			const own = liveSession(sessions, host, session, env);
			return !!own && !isWorkOver(own, host, env);
		};
	} catch {
		return () => true;
	}
}

/**
 * The results the session this runs in gets: its own, and in an Agent's main
 * session those of the Agent whose session does not live. The main session is
 * the one the host started as such, by the names in its environment, as the
 * shim reads them. The host is asked only when a result of the Agent names
 * another session.
 */
export function resultsHere(env: NodeJS.ProcessEnv, hostOf: HostOf): WaitingResult[] {
	const session = hostSessionOf(env);
	const all = session ? waitingResults(env) : [];
	const isOwn = (result: WaitingResult) => sameSession(result.session, session);
	const mainOf = env[ROLE_ENV] === 'main' ? env[AGENT_ENV] : undefined;
	const isAgents = (result: WaitingResult) => !isOwn(result) && result.agent === mainOf;
	if (!all.some(isAgents)) return all.filter(isOwn);
	const lives = liveCheck(hostOf(env), env);
	return all.filter((result) => isOwn(result) || (isAgents(result) && !lives(result)));
}

const NEXT_STEP = "Start a next step only where it has the user's yes already; otherwise ask. Each comes once.";

/** What the session does with the results, before them. */
export const RESULTS_LEAD = `Work that ended while this session waited (kalfa): background, not part of the prompt. Act on the prompt first. Then tell the user of each in a few lines what is done and what is not. Before that read the record of a closed Task and check its proof once at most, with a read-only command (the merge of a change is on the default branch; research or a design answers the goal); the answer of a request that is done was checked already. ${NEXT_STEP}`;

export const CONVERSATION_LEAD = `What came back on the requests of this conversation while it waited (kalfa): background, not part of the prompt. Act on the prompt first. Then act on each request as its line says, check the proof of an answer once at most, and tell the user of each in a few lines. ${NEXT_STEP}`;

const restLine = (n: number, more = ' more') => `${plural(n)}${more} ${n === 1 ? 'waits' : 'wait'}; the next prompt brings ${n === 1 ? 'it' : 'them'}.`;

/** As many of the results, the oldest first, as fit in `room` characters with the lead; the others stay. */
export function giveResults(results: readonly WaitingResult[], room: number, lead = RESULTS_LEAD): Background {
	const textOf = (n: number) => [lead, ...results.slice(0, n).map((r) => `- ${r.text}`), ...(n < results.length ? [restLine(results.length - n)] : [])].join('\n');
	let count = results.length;
	while (count > 0 && textOf(count).length > room) count--;
	if (!count) return { notice: `kalfa: requests: ${restLine(results.length, '')} This one has no room for ${results.length === 1 ? 'it' : 'them'}.` };
	const given = results.slice(0, count);
	return { context: textOf(count), notice: `kalfa: requests: ${plural(count)} given with this prompt${count < results.length ? `; ${restLine(results.length - count)}` : ''}`, given: () => removeResults(given) };
}

/** The other results that came with the queued prompt of `own`, which the prompt itself brings, so it is taken away with them. */
function giveWith(own: WaitingResult, others: readonly WaitingResult[], room: number, lead: string): Background {
	const background = others.length ? giveResults(others, room, lead) : {};
	return {
		...background,
		given() {
			background.given?.();
			removeResults([own]);
		},
	};
}

/**
 * A prompt in a session that results wait for brings them, after all other
 * context. One that an older kalfa queued for a result brings that one by
 * itself, whomever it was left for; when the result is gone, a prompt before it
 * brought it, and the late one is stopped.
 */
export const promptHandler = (hostOf: HostOf) => (event: CoreEvent, { env }: HandlerContext): HandlerResult | undefined => {
	if (event.name !== 'prompt.submit' || event.subagent || isNotification(event.prompt)) return undefined;
	const named = resultOfPrompt(event.prompt);
	const own = named && waitingResults(env).find(({ id }) => id === named.id);
	if (named && !own) return { stop: `kalfa: ${named.what}: a prompt before this one brought the result already, so this one starts no second turn.` };
	const results = resultsHere(env, hostOf).filter(({ path }) => path !== own?.path);
	const lead = isConversation(env) ? CONVERSATION_LEAD : RESULTS_LEAD;
	if (own) return { background: (room) => giveWith(own, results, room, lead) };
	return results.length ? { background: (room) => giveResults(results, room, lead) } : undefined;
};

/** What a session start tells the user about the results that wait for it. */
export function waitingNotice(env: NodeJS.ProcessEnv, hostOf: HostOf): string | undefined {
	const n = resultsHere(env, hostOf).length;
	return n ? `kalfa: requests: ${plural(n)} of work that ended ${n === 1 ? 'waits' : 'wait'}; the next prompt brings ${n === 1 ? 'it' : 'them'}` : undefined;
}
