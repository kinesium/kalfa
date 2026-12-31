// What a Task goes on from: an earlier Task of the same card that has ended, and
// the user's reply to it (ADR 0005, 0006). The first Section of the record
// says it, in parts of the agents Module: a kalfa from before the replies reads
// any such part, and refuses a header with a key that it does not know. The end
// of the earlier Task stands there too, so the session can be told of it from
// this record alone, at each of its starts and on another machine.
import { KalfaError } from './errors.ts';
import { oneLine } from './one-line.ts';
import type { Reply, ReplyKind } from './planner/reply.ts';
import { type Parts, REMEMBER_PART, type Section, type SectionOrigin, type TaskEnd, type TaskRecord, type Verdict, verdictOf } from './task-record.ts';
import { STOP_REASONS } from './work-mode.ts';

const BEFORE_PART = 'agents.before';
const REPLY_PART = 'agents.reply';
const UNDO_PART = 'agents.undo';
/** Of a guided Task: the one that its card had before the user moved it to Ready again. */
const EARLIER_PART = 'agents.earlier';
/** In the close of an autonomous Task on a branch: what its work is, for the Task that goes on from it. */
const AT_PART = 'agents.at';

/** How the earlier Task ended; a design and a stop as its header says it. */
export type EarlierEnd = TaskEnd | { is: 'done' };

export interface After {
	/** The Task before this one, how it ended and when. */
	task: string;
	end: EarlierEnd;
	closedAt: string;
	/** The branch of its work, where this Task goes on from that. */
	branch?: string;
	reply: { is: ReplyKind; text?: string; written: string };
	/** The Tasks whose work this one takes back, the newest first; none for a Task that builds. */
	undoes?: string[];
}

const BEFORE = new RegExp(`^(\\S+), (done|design|stopped: (${STOP_REASONS.join('|')})), closed (\\S+?)(?:, its work on (\\S+))?$`);
const REPLY = /^(go-on|undo), written (\S+)$/;

const quoted = (text: string): string => text.replace(/\r\n?/g, '\n').replace(/^/gm, '> ');
const unquoted = (text: string): string => text.replace(/^> ?/gm, '').trim();

export const endOf = ({ header: { end } }: Pick<TaskRecord, 'header'>): EarlierEnd => end ?? { is: 'done' };

const endWords = (end: EarlierEnd): string => (end.is === 'stopped' ? `stopped: ${end.for}` : end.is);

const onOneLine = (text: string): string => text.replace(/\s+/g, ' ').trim();

/** What the Cleanup keeps of a reply that refuses what the Task before did, so that the next session does not decide the same again. */
function refusalIn({ task, end, reply: { is, text } }: After): string | undefined {
	if (!text || (is === 'go-on' && end.is !== 'done')) return undefined;
	return `- The user refused ${is === 'undo' ? 'the work' : 'a part'} of Task ${task} (kalfa planner task show --task ${task}) and says: "${onOneLine(text)}"`;
}

/** The first Section of a Task that goes on from another one. */
export function afterSection(after: After, closedAt: string, origin: SectionOrigin): Section {
	const { task, end, branch, reply, undoes } = after;
	const refusal = refusalIn(after);
	const parts: Parts = new Map([
		['Done', `This Task goes on from Task ${task}, after the user's reply to it.`],
		...(refusal ? [[REMEMBER_PART, refusal] as const] : []),
		[BEFORE_PART, `${task}, ${endWords(end)}, closed ${after.closedAt}${branch ? `, its work on ${branch}` : ''}`],
		[REPLY_PART, [`${reply.is}, written ${reply.written}`, ...(reply.text ? [quoted(reply.text)] : [])].join('\n\n')],
		...(undoes ? [[UNDO_PART, undoes.join(', ')] as const] : []),
	]);
	return { title: `It goes on from Task ${task}`, closedAt, ...origin, parts };
}

/** What the Task goes on from; none for one that began anew. */
export function afterOf({ sections }: Pick<TaskRecord, 'sections'>): After | undefined {
	const parts = sections[0]?.parts;
	const [, task, ended, reason, closedAt, branch] = BEFORE.exec(parts?.get(BEFORE_PART) ?? '') ?? [];
	const [line = '', ...text] = (parts?.get(REPLY_PART) ?? '').split('\n');
	const [, is, written] = REPLY.exec(line) ?? [];
	if (!task || !closedAt || !is || !written) return undefined;
	const end = (reason ? { is: 'stopped', for: reason } : { is: ended }) as EarlierEnd;
	const said = unquoted(text.join('\n').trim());
	const undoes = parts!.get(UNDO_PART)?.split(', ');
	return { task, end, closedAt, ...(branch && { branch }), reply: { is: is as ReplyKind, ...(said && { text: said }), written }, ...(undoes && { undoes }) };
}

/** The Task that a card had before its guided one: it has ended, and the user moved the card to Ready again after that. */
export interface Earlier {
	task: string;
	closedAt: string;
	verdict: Verdict;
}

const EARLIER = /^(\S+), closed (\S+), (holds|not met|not answered)$/;

/** When a closed Task ended; one from before the times were kept ended with its day. */
export const endedAt = ({ closed, 'closed-at': at, started }: TaskRecord['header']): string => at ?? `${closed ?? started}T23:59:59.999Z`;

export const earlierFrom = (record: TaskRecord): Earlier => ({ task: record.id, closedAt: endedAt(record.header), verdict: verdictOf(record) });

/** The first Section of a Task whose card had one before it. */
export function earlierSection({ task, closedAt: ended, verdict }: Earlier, closedAt: string, origin: SectionOrigin): Section {
	const parts: Parts = new Map([
		['Done', `The card of this Task had Task ${task} before, and the user moved it to Ready again after that one ended.`],
		[EARLIER_PART, `${task}, closed ${ended}, ${verdict}`],
	]);
	return { title: `Its card had Task ${task} before`, closedAt, ...origin, parts };
}

/** The Task that the card had before this guided one; none where this is its first. */
export function earlierOf({ sections }: Pick<TaskRecord, 'sections'>): Earlier | undefined {
	const [, task, closedAt, verdict] = EARLIER.exec(sections[0]?.parts.get(EARLIER_PART) ?? '') ?? [];
	return task && closedAt ? { task, closedAt, verdict: verdict as Verdict } : undefined;
}

/** What the session of a guided Task is told of the one before it. */
export const earlierLines = (earlier: Earlier | undefined): string[] =>
	earlier ? [`This card had a Task before, ${earlier.task}, which ended on ${earlier.closedAt} (Done when ${earlier.verdict}): read its close first (${showTask(earlier.task)}). The user moved the card to Ready again after that, so this is a new yes and a new Task.`] : [];

/** Whether the Task was started by this reply. */
export const isAfter = (record: TaskRecord, { task, written }: Reply): boolean => {
	const after = afterOf(record);
	return after?.task === task && after.reply.written === written;
};

/** The earlier Tasks of the card of `record`, the newest first; one that `read` does not find is the last, by its id alone. */
export function earlierTasks(record: TaskRecord, read: (id: string) => TaskRecord | undefined): { id: string; record?: TaskRecord }[] {
	const found: { id: string; record?: TaskRecord }[] = [];
	const seen = new Set([record.id]);
	for (let id = afterOf(record)?.task; id !== undefined && !seen.has(id); ) {
		seen.add(id);
		const earlier = readOrNone(read, id);
		found.push({ id, record: earlier });
		id = earlier && afterOf(earlier)?.task;
	}
	return found;
}

function readOrNone(read: (id: string) => TaskRecord | undefined, id: string): TaskRecord | undefined {
	try {
		return read(id);
	} catch (error) {
		if (error instanceof KalfaError) return undefined;
		throw error;
	}
}

/** The commit that the work of a closed Task ends with, and the machine that had it then. */
export interface WorkAt {
	commit: string;
	machine?: string;
}

const AT = /^([0-9a-f]{40,64})(?: on (\S+))?$/;

/** The close with the commit and the machine of the work. */
export const withWorkAt = (close: Parts, { commit, machine }: WorkAt): Parts => new Map([...close, [AT_PART, `${commit}${machine ? ` on ${machine}` : ''}`]]);

export function workAt({ close }: Pick<TaskRecord, 'close'>): WorkAt | undefined {
	const [, commit, machine] = AT.exec(close?.get(AT_PART) ?? '') ?? [];
	return commit ? { commit, ...(machine && { machine }) } : undefined;
}

/** The most characters of the user's words in a first prompt; the Task has them whole. */
const WORDS_MAX = 600;

const showTask = (id: string): string => `kalfa planner task show --task ${id}`;

/** What the session is told of the work that its Task goes on from; `hasBranch` says whether it works on a branch. One line each. */
export function afterLines(after: After | undefined, hasBranch: boolean): string[] {
	if (!after) return [];
	const { task, end, closedAt, branch, reply, undoes } = after;
	const says = reply.text ? `"${oneLine(reply.text, WORDS_MAX)}"` : '';
	const undo = undoes && `The user wants the work of this card undone: ${undoes.length === 1 ? 'Task' : 'Tasks'} ${undoes.join(', ')}. Read the close of each (${undoes.map(showTask).join('; ')}). Take back what they merged by a pull request, close their open ones, and build nothing in its place.`;
	if (undo && reply.is === 'undo') return [`${undo}${says ? ` They say: ${says}.` : ''}`];
	const read = `read its close first (${showTask(task)})`;
	const words = 'Where their words and the goal differ, their words hold.';
	if (end.is === 'done') return [`This card goes on from Task ${task}, which was done on ${closedAt}: ${read}. The user refused a part of it and wants: ${says}. ${words} What it merged stays until yours is merged, and See and Undo of your close cover all that the card merged.`];
	const where = branch ? ` Its work is on ${hasBranch ? `this branch already, from ${branch}` : `the branch ${branch}`}. When your pull request replaces an open one of it, close that one.` : '';
	return [`This card goes on from Task ${task}, which stopped${end.is === 'stopped' ? ` (${end.for})` : ''} on ${closedAt}: ${read}. The user answers: ${says}. ${words}${where}`, ...(undo ? [undo] : [])];
}
