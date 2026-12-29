// Before a compaction (the Operator's /compact, or the harness's own near the
// limit or after idle time) the summary is told what the session's own Task
// needs; after it, the summary is kept as the Task's Checkpoint.
import { writeCheckpoint } from '../../src/core/checkpoint.ts';
import type { EventOf, HandlerResult } from '../../src/core/events.ts';
import type { HandlerContext } from '../../src/core/modules.ts';
import { ownOpenTask } from '../../src/core/own-task.ts';
import { compactFocus } from '../../src/core/task-record.ts';

/** What the summary must keep for the session's own Task. A subagent's compaction is its own. */
export function compactBefore(event: EventOf<'compact.before'>, { project, env }: HandlerContext): HandlerResult | undefined {
	if (event.subagent || !project) return undefined;
	const own = ownOpenTask(project.root, env);
	return own ? { context: compactFocus(own) } : undefined;
}

/** The summary becomes the Task's newest Checkpoint. */
export function compactAfter(event: EventOf<'compact.after'>, { project, env }: HandlerContext): HandlerResult | undefined {
	if (event.subagent || !project || !event.summary.trim()) return undefined;
	const own = ownOpenTask(project.root, env);
	if (!own) return undefined;
	const path = writeCheckpoint(project.root, { task: own.id, trigger: event.trigger, at: new Date().toISOString(), session: event.sessionId, summary: event.summary }, env);
	return { notice: `kalfa: checkpoint of Task ${own.id} saved (${event.trigger} compaction): ${path}` };
}
