// A request thread (ADR 0005): one request from one Agent to another, as one
// YAML file in the `requests/` folder of the Memory home, private as the home
// is. The thread is the record; a nudge (nudge.ts) only tells the other side
// to read it. The receiver takes it (the proof of delivery), may ask questions
// the asker replies to, notes the steps of its work, and answers with its
// proof; the asker checks the proof and marks it done, or replies again. Until
// then the receiver may answer again, to correct its answer or add to it, and
// where its work goes on it takes the answer back with a worker's start: the
// thread is taken again, and a done that comes later is refused until the next
// answer. It may note a later step also when the thread is done, such as the
// close of a worker's Task. Either side may drop it before it is done; a
// dropped thread takes nothing more. A thread is never deleted. The asker can
// also be a conversation, which is no Agent: `from.agent` is that word then,
// and `from.session` says which one.
//
// A hop is one request in a chain: a request made by a session that holds a
// taken thread is one hop further than that thread. The request after
// MAX_HOPS waits for the user, who releases or drops it; questions and
// answers inside a thread are no hops (the user, 2026-12-10).
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { stringify } from 'yaml';
import { z } from 'zod';
import { AGENT_NAME } from '../../src/core/agents.ts';
import { CONVERSATION } from '../../src/core/session-env.ts';
import { KalfaError } from '../../src/core/errors.ts';
import { type HostSession, hostSessionSchema, sameSession } from '../../src/core/host-session.ts';
import { commitHome } from '../../src/core/memory/home.ts';
import { withHomeLock } from '../../src/core/memory/home-lock.ts';
import { recordId, slugOf } from '../../src/core/memory/record.ts';
import { parseVersioned, type VersionedFormat } from '../../src/core/versioned-file.ts';

export const STATUSES = ['open', 'taken', 'question', 'answered', 'done', 'dropped'] as const;
export type Status = (typeof STATUSES)[number];
const LIVE: readonly Status[] = ['open', 'taken', 'question', 'answered'];
export const isLive = (thread: Thread): boolean => LIVE.includes(thread.status);

/** What a message does; `request` opens the thread. */
export const VERBS = ['request', 'take', 'ask', 'reply', 'note', 'answer', 'done', 'drop', 'release'] as const;
export type Verb = (typeof VERBS)[number];

/** How many requests of one chain go on by themselves; the next one waits for the user. */
export const MAX_HOPS = 3;

/** Who acts on a thread: its asking Agent, its receiving Agent, or the user. */
export type Side = 'asker' | 'receiver' | 'operator';

const oneLine = z
	.string()
	.trim()
	.min(1)
	.refine((s) => !s.includes('\n'), 'the summary is one line');
const agentName = z.string().regex(AGENT_NAME, 'an Agent name: lower-case letters, digits and dashes');
const time = z.iso.datetime({ offset: true });
const sessionRef = hostSessionSchema;
export type SessionRef = HostSession;

const messageSchema = z.strictObject({
	verb: z.enum(VERBS),
	/** An Agent's name, `operator` or `conversation`. */
	by: z.union([agentName, z.literal('operator')]),
	at: time,
	text: z.string().trim().min(1).optional(),
});
export type Message = z.infer<typeof messageSchema>;

const fileSchema = z.strictObject({
	schema: z.literal(1),
	summary: oneLine,
	/** The asking Agent or `conversation`, and the session that asked when it ran in a session host. */
	from: z.strictObject({ agent: agentName, session: sessionRef.optional() }),
	/** The receiving Agent. */
	to: agentName,
	status: z.enum(STATUSES),
	/** Its place in its chain of requests: 1 for a request no taken thread led to. */
	hops: z.int().min(1),
	/** The thread whose work led to this request. */
	parent: recordId.optional(),
	/** The session that took it. */
	taker: sessionRef.optional(),
	/** The request sessions kalfa started for the thread (nudge.ts), the last one of each side. */
	sessions: z.strictObject({ asker: sessionRef.optional(), receiver: sessionRef.optional() }).optional(),
	/** Set while it waits for the user; no side acts on it but by a drop. */
	waits: z.literal('operator').optional(),
	created: time,
	/** When the receiver was last nudged to take it. */
	nudged: time.optional(),
	messages: z.array(messageSchema).min(1),
});
type ThreadFile = z.infer<typeof fileSchema>;

export const threadFormat: VersionedFormat<ThreadFile> = { name: 'request thread', current: 1, schema: fileSchema };

export interface Thread extends Omit<ThreadFile, 'schema'> {
	id: string;
	/** The Memory home that holds it, the one of both its Agents; not in the file. */
	home: string;
	/** Why the session that read it does not write to it: it is in a home the session only reads. Not in the file. */
	readOnly?: string;
}

export const isFromConversation = ({ from }: Pick<Thread, 'from'>): boolean => from.agent === CONVERSATION;

/** The asker as the subject of a sentence. */
export const askerWords = (thread: Pick<Thread, 'from'>): string => (isFromConversation(thread) ? 'a conversation of the user' : `Agent ${thread.from.agent}`);

export const requestsDir = (home: string): string => join(home, 'requests');
export const threadPath = (home: string, id: string): string => join(requestsDir(home), `${id}.yaml`);

/** Reads a thread for a session that reads `homes`, of which the last is the one it writes to (Place). */
function readThreadFile(homes: readonly string[], home: string, id: string): Thread {
	const path = threadPath(home, id);
	const { schema: _, ...file } = parseVersioned(readFileSync(path, 'utf8'), path, threadFormat);
	const readOnly =
		home === homes.at(-1)
			? undefined
			: `'${id}' is a thread of the Shared home, and nothing is written there from a Local project or from outside every repository (ADR 0004): run this in ${file.from.agent === CONVERSATION ? 'the conversation that asked, or in the repository of' : `the repository of Agent ${file.from.agent} or`} Agent ${file.to}`;
	return { id, home, ...(readOnly ? { readOnly } : {}), ...file };
}

export function renderThread({ id: _id, home: _home, readOnly: _readOnly, ...thread }: Thread): string {
	const file: ThreadFile = { schema: 1, ...thread };
	const checked = fileSchema.safeParse(file);
	if (!checked.success) throw new KalfaError(`the request thread is not valid:\n${z.prettifyError(checked.error)}`);
	return stringify(checked.data, { lineWidth: 0 });
}

export interface ThreadScan {
	threads: Thread[];
	/** One message per file that is not a valid thread; such a file is left out. */
	problems: string[];
}

export function threadIdsIn(home: string): string[] {
	const dir = requestsDir(home);
	return existsSync(dir) ? readdirSync(dir).filter((name) => name.endsWith('.yaml')).map((name) => basename(name, '.yaml')) : [];
}

/** Every thread of the homes, oldest first. */
export function scanThreads(homes: readonly string[]): ThreadScan {
	const scan: ThreadScan = { threads: [], problems: [] };
	for (const home of homes) {
		for (const id of threadIdsIn(home)) {
			try {
				scan.threads.push(readThreadFile(homes, home, id));
			} catch (error) {
				scan.problems.push((error as Error).message);
			}
		}
	}
	scan.threads.sort((a, b) => a.created.localeCompare(b.created) || a.id.localeCompare(b.id));
	return scan;
}

/** The thread `id` of the homes a session reads; the last of them, its own, comes before another that has the same id. */
export function readThread(homes: readonly string[], id: string): Thread {
	if (!recordId.safeParse(id).success) throw new KalfaError(`'${id}' is not a thread id`);
	const home = homes.findLast((home) => existsSync(threadPath(home, id)));
	if (!home) throw new KalfaError(`no request thread '${id}' (kalfa agents request list --all)`);
	return readThreadFile(homes, home, id);
}

/** Refuses a thread of a home that the session only reads, before a step that cannot be taken back. */
export function checkWritable(thread: Thread): void {
	if (thread.readOnly) throw new KalfaError(thread.readOnly);
}

/** Writes the thread and commits it in its Memory home with `message`; refused in a home the session only reads. Whoever changes a thread holds the home's lock from its read on (withHomeLock). */
export function writeThread(thread: Thread, message: string): void {
	checkWritable(thread);
	commitHome(thread.home, { write: [{ path: threadPath(thread.home, thread.id), text: renderThread(thread) }] }, message);
}

/** Writes in the thread, as it is now, the request sessions that kalfa started for its sides, and when a nudge reached its receiver. */
export function writeReached({ home, id }: Pick<Thread, 'home' | 'id'>, { sessions, nudged }: Pick<Thread, 'sessions' | 'nudged'>, message: string): Thread {
	return withHomeLock(home, () => {
		const current = readThread([home], id);
		const next: Thread = { ...current, ...(sessions && { sessions: { ...current.sessions, ...sessions } }), ...(nudged && { nudged }) };
		writeThread(next, message);
		return next;
	});
}

/** A new id from the summary, unique in the homes the session reads. */
export function newThreadId(homes: readonly string[], summary: string): string {
	const base = slugOf(summary) || 'request';
	const taken = (id: string) => homes.some((home) => existsSync(threadPath(home, id)));
	if (!taken(base)) return base;
	for (let n = 2; ; n++) if (!taken(`${base}-${n}`)) return `${base}-${n}`;
}

export interface NewThread {
	id: string;
	home: string;
	summary: string;
	from: Thread['from'];
	to: string;
	text: string;
	at: string;
	/** The taken thread whose work led to this request. */
	parent?: Thread;
}

/** A new open thread, one hop past its parent; past MAX_HOPS it waits for the user. */
export function openThread({ id, home, summary, from, to, text, at, parent }: NewThread): Thread {
	if (from.agent === to) throw new KalfaError(`Agent ${to} cannot ask itself; work of its own is a Task`);
	const hops = parent ? parent.hops + 1 : 1;
	return {
		id,
		home,
		summary,
		from,
		to,
		status: 'open',
		hops,
		...(parent ? { parent: parent.id } : {}),
		...(hops > MAX_HOPS ? { waits: 'operator' as const } : {}),
		created: at,
		messages: [{ verb: 'request', by: from.agent, at, text }],
	};
}

interface Rule {
	by: readonly Side[];
	from: readonly Status[];
	/** The status after it; none keeps the status. */
	to?: Status;
	text: 'needed' | 'optional' | 'none';
	/** What the text is, in a refusal. */
	what?: string;
}

const RULES: Record<Exclude<Verb, 'request'>, Rule> = {
	take: { by: ['receiver'], from: ['open'], to: 'taken', text: 'none' },
	ask: { by: ['receiver'], from: ['taken'], to: 'question', text: 'needed', what: 'the question' },
	reply: { by: ['asker'], from: ['question', 'answered'], to: 'taken', text: 'needed', what: 'the reply' },
	// A step of the receiver's work (a worker started, a worker's Task closed): the record only, it nudges no one. The work can go on after the answer, so a thread takes it until it is dropped.
	note: { by: ['receiver'], from: ['taken', 'question', 'answered', 'done'], text: 'needed', what: 'the step' },
	answer: { by: ['receiver'], from: ['taken', 'answered'], to: 'answered', text: 'needed', what: 'the answer and its proof' },
	done: { by: ['asker'], from: ['answered'], to: 'done', text: 'optional' },
	drop: { by: ['asker', 'receiver', 'operator'], from: LIVE, to: 'dropped', text: 'needed', what: 'why it is dropped' },
	release: { by: ['operator'], from: LIVE, text: 'none' },
};

/** `taken, question or answered`. */
const eitherOf = (words: readonly string[]): string => words.join(', ').replace(/, ([^,]*)$/, ' or $1');

export const isAnswerTakenBack = ({ status, messages }: Thread): boolean => status === 'taken' && messages.findLast(({ verb }) => verb !== 'note')?.verb === 'answer';

const TAKEN_BACK = 'the receiving Agent took its answer back, since its work goes on. Do nothing now: its next answer comes as the first one did, and is the one to check';

const SIDE_NAMES: Record<Side, string> = { asker: 'the asking Agent', receiver: 'the receiving Agent', operator: 'the user' };

export interface Act {
	side: Side;
	/** The Agent's name, `operator` or `conversation`. */
	by: string;
	at: string;
	text?: string;
	/** The session that acts; a take records it as the taker. */
	session?: SessionRef;
}

/** The thread after `verb`, or a KalfaError that says why it cannot happen now. */
export function applyVerb(thread: Thread, verb: Exclude<Verb, 'request'>, act: Act): Thread {
	const rule = RULES[verb];
	if (!rule.by.includes(act.side)) throw new KalfaError(`only ${rule.by.map((s) => SIDE_NAMES[s]).join(' or ')} may ${verb} '${thread.id}'`);
	if (!rule.from.includes(thread.status)) {
		const why = act.side === 'asker' && isAnswerTakenBack(thread) ? `. ${TAKEN_BACK} (kalfa agents request show ${thread.id})` : '';
		throw new KalfaError(`'${thread.id}' is ${thread.status}; ${verb} needs it ${eitherOf(rule.from)}${why}`);
	}
	if (verb === 'release' && !thread.waits) throw new KalfaError(`'${thread.id}' does not wait for the user`);
	if (thread.waits && verb !== 'release' && verb !== 'drop') throw new KalfaError(`'${thread.id}' waits for the user (hop ${thread.hops} of a chain); only the user releases it, or a side drops it`);
	const text = act.text?.trim() || undefined;
	if (rule.text === 'needed' && !text) throw new KalfaError(`give ${rule.what} on stdin`);
	if (rule.text === 'none' && text) throw new KalfaError(`${verb} takes no text`);
	// A release ends the wait; a drop ends the thread, and the wait with it.
	const { waits: _, ...rest } = thread;
	const next: Thread = verb === 'release' || verb === 'drop' ? rest : { ...thread };
	if (rule.to) next.status = rule.to;
	if (verb === 'take' && act.session) next.taker = act.session;
	next.messages = [...thread.messages, { verb, by: act.by, at: act.at, ...(text ? { text } : {}) }];
	return next;
}

/** Adds a step of the receiver's work to the thread as it is now, in one commit; returns the thread with it. `what` names the step in the history. */
export function noteStep(home: string, id: string, step: Pick<Act, 'by' | 'at' | 'text'>, what: string): Thread {
	return withHomeLock(home, () => {
		const next = applyVerb(readThread([home], id), 'note', { side: 'receiver', ...step });
		writeThread(next, `request note ${id} (${step.by}): ${what}`);
		return next;
	});
}

export function takeAnswerBack(home: string, id: string, step: Pick<Act, 'by' | 'at' | 'text'>): Thread {
	return withHomeLock(home, () => {
		const thread = readThread([home], id);
		if (thread.status === 'taken') return thread;
		if (thread.status !== 'answered') throw new KalfaError(`'${id}' is ${thread.status} now, so no worker starts for it`);
		const next: Thread = { ...applyVerb(thread, 'note', { side: 'receiver', ...step }), status: 'taken' };
		writeThread(next, `request taken again ${id} (${step.by}): the work goes on after the answer`);
		return next;
	});
}

/** The threads to `agent` that the session `session` works on now: it took them, or kalfa started it for their receiver. */
export const heldBy = (threads: readonly Thread[], agent: string, session: SessionRef | undefined): Thread[] =>
	threads.filter((t) => t.to === agent && (t.status === 'taken' || t.status === 'question') && (sameSession(t.taker, session) || sameSession(t.sessions?.receiver, session)));

/** Whether `session` works `thread`: it took it, or kalfa started it for a side. */
export const isWorkedBy = (thread: Thread, session: SessionRef | undefined): boolean => [thread.taker, thread.sessions?.asker, thread.sessions?.receiver].some((ref) => sameSession(ref, session));

/** Whether `session` is on `thread`: it asked, or works it. */
export const isOn = (thread: Thread, session: SessionRef | undefined): boolean => sameSession(thread.from.session, session) || isWorkedBy(thread, session);
