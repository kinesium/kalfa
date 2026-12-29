// How a request thread reads: one line at the session start, an item of
// `kalfa agents request list`, the whole thread for `kalfa agents request show`,
// and its JSON for other programs.
import type { RequestDetailJson, RequestJson } from '../../src/cli/json.ts';
import type { Detail, Item } from '../../src/cli/output.ts';
import { requestShortIds } from '../../src/core/short-id.ts';
import { elsewhereWords } from './elsewhere.ts';
import { sessionWords } from '../../src/core/host-session.ts';
import { isFromConversation, type Thread } from './threads.ts';

export const waitLine = (t: Thread): string => `it waits for the Operator (hop ${t.hops} of a chain): the Operator runs kalfa agents request release ${t.id}, or a side drops it`;

/** One line: id, status, the two Agents, the hop when past the first, the machine it is in work on when that is another one, and the summary. */
export function threadLine(t: Thread, env: NodeJS.ProcessEnv): string {
	const hop = t.hops > 1 ? `, hop ${t.hops}` : '';
	const waits = t.waits ? ' [waits for the Operator]' : '';
	const elsewhere = elsewhereWords(t, env);
	return `- ${t.id} (${t.status}, ${t.from.agent} → ${t.to}${hop})${waits}${elsewhere ? ` [${elsewhere}]` : ''}: ${t.summary}`;
}

/** A thread in the list. */
export function threadItem(t: Thread, env: NodeJS.ProcessEnv): Item {
	const elsewhere = elsewhereWords(t, env);
	const { asker, receiver } = requestShortIds(t.id);
	return {
		state: t.waits ? 'waits' : t.status,
		id: t.id,
		facts: [`${t.from.agent}${isFromConversation(t) ? '' : ` ${asker}`} → ${t.to} ${receiver}`],
		text: t.summary,
		more: [...(t.waits ? [['yours', `kalfa agents request release ${t.id}, since it is hop ${t.hops} of a chain`] as const] : []), ...(elsewhere ? [['where', elsewhere] as const] : [])],
	};
}

/** The whole thread, its messages in order. */
export const threadDetail = (t: Thread): Detail => ({
	title: `${t.id} · ${t.summary}`,
	facts: [
		['status', t.status],
		['from', isFromConversation(t) ? `a conversation${t.from.session ? `, ${sessionWords(t.from.session)}` : ''}` : `${t.from.agent}, short id ${requestShortIds(t.id).asker}`],
		['to', `${t.to}, short id ${requestShortIds(t.id).receiver}`],
		['hop', t.hops > 1 || t.parent ? `${t.hops}${t.parent ? `, it serves ${t.parent}` : ''}` : undefined],
		['created', t.created],
		['waits', t.waits && waitLine(t)],
	],
	text: t.messages.map((m) => `--- ${m.verb} by ${m.by}, ${m.at}${m.text ? `\n${m.text}` : ''}`).join('\n\n'),
});

export function requestJson(t: Thread): RequestJson {
	const { verb, by, at } = t.messages.at(-1)!;
	return {
		id: t.id,
		shortIds: requestShortIds(t.id),
		summary: t.summary,
		from: t.from,
		to: t.to,
		status: t.status,
		hops: t.hops,
		parent: t.parent,
		waits: t.waits,
		taker: t.taker,
		sessions: t.sessions,
		created: t.created,
		nudged: t.nudged,
		last: { verb, by, at },
	};
}

export const requestDetailJson = (t: Thread): RequestDetailJson => ({ ...requestJson(t), messages: t.messages });
