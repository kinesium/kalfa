// What the planner adds at a session start beside its part of the session
// report (session-report.ts): the count of the work that is no Task yet
// (waiting-work.ts), and the wake for a continue word (continue.ts).
import type { EventOf, HandlerResult } from '../../src/core/events.ts';
import type { HandlerContext } from '../../src/core/modules.ts';
import { firstPromptWake } from './continue.ts';
import { waitingWork } from './waiting-work.ts';

export function sessionStart(event: EventOf<'session.start'>, context: HandlerContext): HandlerResult | undefined {
	if (event.subagent) return undefined;
	const wake = context.project && firstPromptWake(context.project, context.env, event.source);
	const result = { ...waitingWork(context), ...(wake && { wake }) };
	return Object.keys(result).length ? result : undefined;
}

/** Without a task list the Section stays in the record only. */
export function taskListMapping({ section }: EventOf<'section.close'>, { capabilities }: HandlerContext): HandlerResult | undefined {
	return capabilities.has('task-list') ? { context: `Task list: mark the item for "${section.title}" completed.` } : undefined;
}
