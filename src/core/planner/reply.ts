// The Operator's reply to a Task that has ended (ADR 0006): the yes with which
// its card goes on, or is undone. It stands in the words of the Note, and its
// first line is its mark, which names the Task that it answers. So nothing
// compares the times of two machines: the next Task of the card takes the place
// of the one that was answered, and the reply waits no longer. It has no field
// of its own, since an older kalfa refuses a Note with one that it does not know.
import type { Note, Words } from './note.ts';

export const REPLIES = ['go-on', 'undo'] as const;
export type ReplyKind = (typeof REPLIES)[number];

export interface Reply {
	is: ReplyKind;
	/** The Task that it answers. */
	task: string;
	/** What they wrote; an undo can have none. */
	text?: string;
	written: string;
}

const MARK = /^\[(go-on|undo) (\S+)\]$/;

/** The words of a reply. */
export const replyWords = (is: ReplyKind, task: string, text?: string): string => [`[${is} ${task}]`, ...(text ? [text] : [])].join('\n');

/** The reply that one text of the words is, if any: the one reader of the mark, so words that are refused as a reply and words that are read as one are the same. */
export function replyIn({ text, written }: { text: string; written: string }): Reply | undefined {
	const [first = '', ...rest] = text.split(/\r?\n/);
	const [, is, task] = MARK.exec(first) ?? [];
	const said = rest.join('\n').trim();
	return is && task ? { is: is as ReplyKind, task, ...(said && { text: said }), written } : undefined;
}

/** The last reply in the words, whatever became of it. */
export const newestReply = (words: Words | undefined): Reply | undefined => words?.map(replyIn).find((reply) => reply !== undefined);

/** The reply that waits for its start: the Note has the mark, and still the Task that was answered. */
export function waitingReply({ state, mode, task, words }: Pick<Note, 'state' | 'mode' | 'task' | 'words'>): Reply | undefined {
	const reply = state === 'inbox' && mode ? newestReply(words) : undefined;
	return reply && reply.task === task?.id ? reply : undefined;
}
