// Before a compaction (the user's /compact, or the harness's own near the
// limit or after idle time) the summary is told what the session's own Task
// needs; after it, the summary is kept as the Task's handoff. A handoff to
// another session is the agent's own to write, so it brings the record up to
// date first.
import { writeHandoff } from '../../src/core/handoff.ts';
import { asInWork } from '../../src/core/mode-in-work.ts';
import type { EventOf, HandlerResult } from '../../src/core/events.ts';
import type { HandlerContext } from '../../src/core/modules.ts';
import { ownOpenTask } from '../../src/core/own-task.ts';
import { compactFocus } from '../../src/core/task-record.ts';
import { taskProject } from '../../src/core/task-store.ts';

/** What the agent does before it writes a handoff, which it can do as a summariser cannot. */
const BRING_UP_TO_DATE = 'First bring the live part of its record up to date with `kalfa planner task update`: tick the steps that are done, and add the decisions with why and the open questions that it does not have.';

/** What the summary must keep for the session's own Task. A subagent's compaction is its own. */
export function compactBefore(event: EventOf<'compact.before'>, { project, env }: HandlerContext): HandlerResult | undefined {
	if (event.subagent || !project) return undefined;
	const own = ownOpenTask(project.root, env);
	if (!own) return undefined;
	const focus = compactFocus(asInWork(own, taskProject(project.root, env), env));
	return { context: event.trigger === 'handoff' ? `${focus}\n${BRING_UP_TO_DATE}` : focus };
}

/** The summary becomes the Task's newest handoff. */
export function compactAfter(event: EventOf<'compact.after'>, { project, env }: HandlerContext): HandlerResult | undefined {
	if (event.subagent || !project || !event.summary.trim()) return undefined;
	const own = ownOpenTask(project.root, env);
	if (!own) return undefined;
	const path = writeHandoff(project.root, { task: own.id, trigger: event.trigger, at: new Date().toISOString(), session: event.sessionId, summary: event.summary }, env);
	// The harness shows a handoff itself.
	return event.trigger === 'handoff' ? undefined : { notice: `kalfa: handoff of Task ${own.id} saved (${event.trigger} compaction): ${path}` };
}
