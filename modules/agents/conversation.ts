import { mkdirSync, readdirSync, rmSync, statSync, existsSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { AgentHost } from '../../src/core/agent-host.ts';
import { KalfaError } from '../../src/core/errors.ts';
import { type HostSession, isElsewhere, sameSession, sessionWords } from '../../src/core/host-session.ts';
import { machineCacheDir } from '../../src/core/machine-paths.ts';
import { withHomeLock } from '../../src/core/memory/home-lock.ts';
import type { Place } from '../../src/core/memory/homes.ts';
import { oneLine } from '../../src/core/one-line.ts';
import { CONVERSATION } from '../../src/core/session-env.ts';
import { leaveResult, RESULT_MS } from '../../src/core/waiting-results.ts';
import { type Left, sendLeft } from './results.ts';
import { isFromConversation, type Message, type SessionRef, type Thread, type Verb } from './threads.ts';

const SUMMARY_MAX = 200;

export const NO_WORKERS = 'a conversation starts no workers and no orchestrators: the work goes to the Agent that owns it, as a request (kalfa agents request new)';

export const isAskedBy = (thread: Thread, session: SessionRef | undefined): boolean => isFromConversation(thread) && sameSession(thread.from.session, session);

interface News {
	how: string;
	next: string;
}

const NEWS: Partial<Record<Verb, (thread: Thread, by: string, show: string) => News>> = {
	ask: ({ id }, _by, show) => ({ how: 'asks a question', next: `Read it (${show}), then answer it: kalfa agents request reply ${id}. When the answer is the Operator's to give, ask them first.` }),
	answer: ({ id }, _by, show) => ({ how: 'is answered', next: `Read the answer and check its proof (${show}), then kalfa agents request done ${id}, or reply with what is missing. Tell the Operator the outcome in a few lines.` }),
	drop: (_thread, by, show) => ({ how: `was dropped by ${by === 'operator' ? 'the Operator' : `Agent ${by}`}`, next: `Read why (${show}) and tell the Operator the reason in a few lines.` }),
};

function newsOf(thread: Thread): Message | undefined {
	if (!isFromConversation(thread)) return undefined;
	const last = thread.messages.findLast(({ verb }) => verb !== 'note');
	return last && last.by !== CONVERSATION && NEWS[last.verb] ? last : undefined;
}

function leftOf(thread: Thread, { verb, by }: Message): Left {
	const show = `kalfa agents request show ${thread.id}`;
	const { how, next } = NEWS[verb]!(thread, by, show);
	const line = `Request ${thread.id} to Agent ${thread.to} ${how}: ${oneLine(thread.summary, SUMMARY_MAX)}`;
	return { kind: 'request', asked: thread.from.session, agent: CONVERSATION, line, turn: next, text: `${line}\n  ${next}` };
}

const toldDir = (env: NodeJS.ProcessEnv): string => join(machineCacheDir(env), 'told');
const toldPath = (env: NodeJS.ProcessEnv, { id }: Thread, { at }: Message): string => join(toldDir(env), `${id}.${Date.parse(at)}`);

function markTold(env: NodeJS.ProcessEnv, thread: Thread, news: Message, now: number): void {
	const dir = toldDir(env);
	mkdirSync(dir, { recursive: true });
	writeFileSync(toldPath(env, thread, news), '');
	for (const name of readdirSync(dir)) {
		const at = statSync(join(dir, name), { throwIfNoEntry: false })?.mtimeMs;
		if (at !== undefined && now - at > RESULT_MS) rmSync(join(dir, name), { force: true });
	}
}

function newsToTell(thread: Thread, env: NodeJS.ProcessEnv, now: number): { news: Message; session: HostSession } | undefined {
	const news = newsOf(thread);
	const { session } = thread.from;
	if (!news || !session || isElsewhere(session, env) || now - Date.parse(news.at) > RESULT_MS) return undefined;
	return existsSync(toldPath(env, thread, news)) ? undefined : { news, session };
}

export const waitsToBeTold = (thread: Thread, env: NodeJS.ProcessEnv, now = Date.now()): boolean => !!newsToTell(thread, env, now);

function leaveOnce(thread: Thread, env: NodeJS.ProcessEnv, now: number): { left: Left; id: string; session: HostSession } | undefined {
	return withHomeLock(thread.home, () => {
		const due = newsToTell(thread, env, now);
		if (!due) return undefined;
		const left = leftOf(thread, due.news);
		const id = leaveResult(env, { agent: left.agent, session: due.session, text: left.text }, now);
		markTold(env, thread, due.news, now);
		return { left, id, session: due.session };
	});
}

export function tellConversation(thread: Thread, { host, env }: { host: AgentHost | undefined; env: NodeJS.ProcessEnv }, now = Date.now()): string[] {
	if (!newsOf(thread)) return [];
	const { session: asked } = thread.from;
	if (isElsewhere(asked, env)) return [`${sessionWords(asked)}, the conversation that asked, is told there once the thread has come to that machine; nothing is sent from this one`];
	if (!waitsToBeTold(thread, env, now)) return [];
	try {
		const kept = leaveOnce(thread, env, now);
		if (!kept) return [];
		const whom = `the conversation that asked, ${sessionWords(kept.session)}`;
		const { sent, why, unnoticed } = sendLeft(kept.left, kept.id, kept.session.id, kept.session.host === host?.name ? host : undefined);
		if (sent) return [`${whom}: ${host!.name} types it there as a prompt of its own once that session is free`];
		return [`${whom}: its next prompt brings it${why ? ` (${why})` : ''}${unnoticed ? `; the Operator gets no notice of it (${unnoticed})` : ''}`];
	} catch (error) {
		if (!(error instanceof KalfaError)) throw error;
		return [`the conversation that asked is not told yet: ${error.message}; the next kalfa agents request nudge tells it`];
	}
}

export const CONVERSATION_LINE =
	'This is a conversation: a talk with the Operator about one subject, of no Agent and no repository. It has no Task, no Section and no Plan; the talk and its request threads are the record. Start no workers, and change no repository or live system that an Agent owns (kalfa agents list); reading is free. Such work goes to its owner as a request, one for each Agent (kalfa agents request new --to <agent>), and only after the Operator said yes to it. Each question and each answer comes here as a prompt of its own ("kalfa request result <id>: …"): this conversation replies, checks the proof and says done itself; the request skill says how. What the Operator states to be kept goes into memory at once (kalfa memory add --layer personal).';

const PLACES: Record<NonNullable<Place['kind']>, string> = {
	shared: 'It counts as Shared: its memory and its requests go to every machine that syncs, so put nothing of a Local project into them, and open no files of one.',
	local: 'It counts as Local: its memory stays on this machine, and no request goes from it to an Agent with a Shared project.',
};

export const conversationLines = ({ kind }: Place): string[] => [CONVERSATION_LINE, ...(kind ? [PLACES[kind]] : [])];
