// The work in the session report: the open Plans, and the open Tasks or the Task
// that the session goes on with after /clear, /compact or a fork. After /clear
// the user sees the few lines of that Task, and its brief waits for a continue
// word (continue.ts). After some days with no activity in the repository, a new
// session starts with the Recap instead of the list of open Tasks.
import { markActiveDay } from '../../src/core/active-days.ts';
import type { ContextPart } from '../../src/core/context-fit.ts';
import { taskRoleOf } from '../../src/core/agents.ts';
import type { SessionStartSource } from '../../src/core/events.ts';
import { hasNamedTask, heldElsewhere, isOrchestrator, ownTaskId } from '../../src/core/own-task.ts';
import { findPlans, isOpenPlan, planSummary } from '../../src/core/plans.ts';
import type { Project } from '../../src/core/project.ts';
import { idleDays, lastActivity, markSession, recapTask, recapView } from '../../src/core/recap.ts';
import { samePath } from '../../src/core/same-path.ts';
import { recapAfterDays, type Settings } from '../../src/core/settings.ts';
import { missingBranches } from '../../src/core/task-branches.ts';
import { liveLines } from '../../src/core/task-live.ts';
import { fewLines, LISTED_MAX, taskBranches, taskInShort, type TaskRecord } from '../../src/core/task-record.ts';
import { lastWrite, scanRecords } from '../../src/core/task-store.ts';
import { GO_ON_HERE, heldWords } from './parts.ts';
import { givingEnd, givingList, plural, type ReportContext, type ReportPart, type SessionStart } from '../../src/core/report.ts';
import { isConversation } from '../../src/core/session-env.ts';
import { type Continuation, continuation, briefContext } from './continue.ts';

function planReport(project: Project): ReportPart {
	const globs = project.file?.plans ?? [];
	if (!globs.length) return {};
	const { plans, problems } = findPlans(project.root, globs);
	const open = plans.filter(isOpenPlan);
	const context = open.length ? ['Open Plans in this repository (kalfa planner plan list):', ...open.map(planSummary)].join('\n') : undefined;
	return {
		context,
		gives: context ? [givingList('plans', context, 'the open Plans', 'kalfa planner plan list')] : [],
		summary: open.length ? plural(open.length, 'open Plan') : undefined,
		notice: problems.length ? `kalfa: Plans: ${problems.join('; ')}` : undefined,
	};
}

/** Open Tasks other than the branch's that the session report names, the most recently written first. */
const OTHER_TASKS_SHOWN = 3;

/** After these the session goes on with the work it had, so the brief loads at once. */
const RELOAD_SOURCES: ReadonlySet<SessionStartSource> = new Set(['compact', 'fork']);

/** After /clear: the few lines for the user, unless the environment shows the Task itself, and a pointer for the agent; the first prompt has a wake (continue.ts). */
function clearReport({ record, repo, from }: Continuation, root: string, env: NodeJS.ProcessEnv, isShown: boolean): ReportPart {
	const elsewhere = samePath(repo, root) ? '' : ` in ${repo}`;
	const what = from === 'line' ? `the line of work of this session, ${record.header.status}${elsewhere}` : 'open on this branch';
	const handoff = `kalfa planner task show --brief --task ${record.id}${elsewhere}`;
	// A worker and an orchestrator have no work but their Task: the first prompt can be the user's answer to what they asked, or the result of an orchestrator's part.
	const other = taskRoleOf(env)
		? `Any other first prompt is about this Task too (${isOrchestrator(env) ? 'a result or an answer of a part, or ' : ''}the user's word): read the brief first (${handoff}).`
		: `Any other first prompt is a new task: read the brief (${handoff}) only when the prompt is about Task ${record.id}.`;
	return {
		context: [
			`Task ${record.id} is ${what}; the user sees it in a few lines.`,
			`If the first prompt is a continue word, the Task's brief comes with it. ${other}`,
		].join(' '),
		notice: isShown ? undefined : `kalfa: ${fewLines(record)}${elsewhere ? `\n  Repository: ${repo}` : ''}\nType "continue" to load its brief, or give a new task.`,
	};
}

const heldLines = (record: TaskRecord, env: NodeJS.ProcessEnv): string[] => [heldWords(record, env)].flatMap((words) => (words ? [`  ${words}`] : []));

/** The session's own Task, at more length than the others and with its live part, since the session works on it. */
function ownTaskLines(record: TaskRecord, env: NodeJS.ProcessEnv): string {
	const { goal, doneWhen, next } = taskInShort(record);
	const live = liveLines(record.live).map((text) => text.replace(/^/gm, '  '));
	return [`- ${record.id}: ${goal} (${record.sections.length} Section(s))`, ...heldLines(record, env), ...(doneWhen ? [`  Done when: ${doneWhen}`] : []), ...live, ...(next ? [`  Next: ${next}`] : [])].join('\n');
}

/** `missing`: what to say of its branch when this machine has none of it. */
function otherTaskLines(record: TaskRecord, missing: string | undefined, env: NodeJS.ProcessEnv): string {
	const { goal, next } = taskInShort(record, LISTED_MAX);
	return [`- ${record.id}: ${goal}`, ...heldLines(record, env), ...(missing ? [`  Not here: ${missing}`] : []), ...(next ? [`  Next: ${next}`] : [])].join('\n');
}

/** How a session gets a Task, for one that has none: the worker's and the orchestrator's prompt says it to those. */
const START_HINT = [
	'Tasks (kalfa planner): start one with `kalfa planner task start "<goal>" --done-when "<what is true when it is done>"` as soon as the work has a goal and an end, such as a feature or a fix, and say so in one line; a question or research needs none.',
	'It carries the work over to later sessions, so keep its steps, its decisions with why, its open questions and its key files current with `kalfa planner task update` beside your other tool calls.',
	'For a Task that is open already, `kalfa planner task switch <id>`.',
	'Work that the user wants to keep for later is a Note: `kalfa planner note add --title "<title>"`.',
].join(' ');

function taskReport(project: Project, event: SessionStart, { env, arrived, duties }: ReportContext): ReportPart {
	const next = event.source === 'clear' ? continuation(project, env) : undefined;
	if (next) return clearReport(next, project.root, env, duties?.has('work-view') === true);
	const { records, problems } = scanRecords(project.root, env);
	const notice = problems.length ? `kalfa: Task Records left out: ${problems.join('; ')}` : undefined;
	const open = records.filter((r) => r.header.status === 'open');
	const start = taskRoleOf(env) ? undefined : START_HINT;
	if (!open.length) return { context: start, notice };

	const id = ownTaskId(project.root, env);
	const own = open.find((r) => r.id === id);
	if (own && RELOAD_SOURCES.has(event.source)) return { ...briefContext(own, project.root, env), summary: `brief of Task ${own.id} loaded again`, notice };

	// The session's own Task, and of the others only the most recently written.
	const others = open.filter((r) => r !== own).sort((a, b) => lastWrite(b).getTime() - lastWrite(a).getTime());
	const shown = others.slice(0, OTHER_TASKS_SHOWN);
	const missing = missingBranches(shown, project.root, env, arrived?.view.code);
	const otherLines = [...shown.map((record) => otherTaskLines(record, missing.get(record.id), env)), ...(others.length > shown.length ? [`- … and ${others.length - shown.length} more open (kalfa planner task list)`] : [])].join('\n');
	const ownLines = own && ownTaskLines(own, env);
	const lines = [...(ownLines ? [ownLines] : []), ...(otherLines ? [otherLines] : [])];
	const isHeld = [...(own ? [own] : []), ...shown].some((record) => heldElsewhere(record, env));
	const working = `Keep where your Task stands current with \`kalfa planner task update\` and \`kalfa planner task step <n>\`; record each closed Section with \`kalfa planner section close "<title>"\` (parts on stdin); close the Task with \`kalfa planner task close\` once its Done when line holds.`;
	const hint = [own ? working : start, isHeld ? `${GO_ON_HERE}.` : undefined].filter(Boolean).join(' ');
	const summary = [own ? `Task ${own.id} open ${hasNamedTask(env) || !taskBranches(own.header).length ? 'in this session' : 'on this branch'} (after /clear, "continue" loads its brief)` : undefined, others.length ? plural(others.length, own ? 'other open Task' : 'open Task') : undefined]
		.filter(Boolean)
		.join(' · ');
	return { context: ['Open Tasks in this repository (a text that ends in … is cut; kalfa planner task show --brief --task <id> has it whole):', ...lines, ...(hint ? [hint] : [])].join('\n'), gives: [...(otherLines ? [givingList('tasks', otherLines, 'the other open Tasks', 'kalfa planner task list')] : []), ...(ownLines && own.live ? [givingEnd('tasks', ownLines, `Task ${own.id}`, `kalfa planner task show --brief --task ${own.id}`)] : [])], summary, notice };
}

/**
 * A new session after `recap.after-days` days without activity: the agent
 * gets the Recap and tells it before other work; the user sees the few lines.
 * Every new session counts as activity, so the Recap shows once per absence.
 */
function recapReport(project: Project, settings: Settings, event: SessionStart, env: NodeJS.ProcessEnv): ReportPart | undefined {
	if (event.source !== 'startup') return undefined;
	const since = lastActivity(project.root, env);
	markSession(project.root);
	const now = new Date();
	const days = since ? idleDays(since, now) : 0;
	const record = recapTask(project.root, env);
	if (days < recapAfterDays(settings) || !record) return undefined;
	const recap = recapView(project.root, project.file?.plans ?? [], env, { now });
	return {
		context: [
			`The user comes back to this repository after ${plural(days, 'day')} without activity. Before other work, tell the user in a few sentences where the work stood, why (the Decisions) and the next step, as /where-was-i does; read the last handoff when the record does not tell enough. The Recap (kalfa planner recap):`,
			recap,
		].join('\n\n'),
		gives: [givingEnd('recap', recap, 'the Recap', 'kalfa planner recap')],
		summary: `Recap after ${plural(days, 'day')} away`,
		notice: `kalfa: ${plural(days, 'day')} since the last activity here.\n${fewLines(record)}\n/where-was-i tells the line of thinking.`,
	};
}

/** What a session start says of the work in its repository: after days away the Recap, in the place of the open Tasks. */
export function workParts(event: SessionStart, context: ReportContext): ReportPart[] {
	const { project, machine, env } = context;
	if (!project) return isConversation(env) || taskRoleOf(env) || event.subagent ? [] : [{ at: 'tasks', context: START_HINT }];
	// Every session start is an Active day, whatever started it (a /clear on a new day too).
	markActiveDay(project.root, env);
	if (isConversation(env)) return [];
	const recap = recapReport(project, machine, event, env);
	return [{ at: 'plans', ...planReport(project) }, recap ? { at: 'recap', ...recap } : { at: 'tasks', ...taskReport(project, event, context) }];
}
