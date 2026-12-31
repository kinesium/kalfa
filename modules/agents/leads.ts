// The sessions that lead a Task with parts (ADR 0005), its owners: an
// orchestrator, from the start of its Task, and a worker, from the first part that
// it starts. `kalfa agents worker` and `kalfa agents request new` add the part to
// the Task Record of the session that runs them, and the part's own record keeps
// the state (../planner/parts.ts). A worker that leads keeps its session, its
// branch and its role, and still does its own part. A part starts no parts, so one
// owner holds all of a piece of work: what a part finds beside its Task, it tells
// its owner in its close. The work of a request thread has the thread's request
// session as its owner.
import { existsSync } from 'node:fs';
import type { AgentHost, HostOf } from '../../src/core/agent-host.ts';
import { taskRoleOf } from '../../src/core/agents.ts';
import { KalfaError } from '../../src/core/errors.ts';
import { workSessionOf } from '../../src/core/host-session.ts';
import { readLine } from '../../src/core/line-of-work.ts';
import { projectKey } from '../../src/core/memory/home.ts';
import { lineRecord, type NamedTask, namedTask, ownTaskId } from '../../src/core/own-task.ts';
import { mainCheckout } from '../../src/core/private-dir.ts';
import { samePath } from '../../src/core/same-path.ts';
import { taskBranches, type TaskRecord, type WorkPart } from '../../src/core/task-record.ts';
import { changeRecord, readRecord, scanRecords, taskProject } from '../../src/core/task-store.ts';
import type { WorkMode } from '../../src/core/work-mode.ts';
import { partsInShort } from '../planner/api.ts';
import { PARTS_AUTONOMOUS } from './autonomous.ts';
import { liveSession } from './results.ts';

/** A Task and the main checkout of its repository, which has its record. */
export type LedTask = NamedTask;

type PartKind = 'worker' | 'request';

function requireOpen(own: LedTask, role: string): LedTask {
	if (own.record.header.status !== 'open') throw new KalfaError(`Task ${own.record.id} of this ${role} session is closed, so it starts no new part`);
	return own;
}

function ofOrchestrator(env: NodeJS.ProcessEnv): LedTask {
	const own = namedTask(env);
	if (!own) throw new KalfaError('this orchestrator session has no Task to list the part in; record a Section in it first, which makes it the session\'s own again: kalfa planner section close "<title>" --task <id>');
	return requireOpen(own, 'orchestrator');
}

const lineOf = (env: NodeJS.ProcessEnv) => {
	const session = workSessionOf(env);
	return session && readLine(env, session);
};

/** The Task of this worker session, open or closed: its named one, else the one of the branch at `root`, or where it runs elsewhere, of the checkout it wrote from last. */
function taskOfWorker(root: string | undefined, env: NodeJS.ProcessEnv): LedTask | undefined {
	const named = namedTask(env);
	if (named) return named;
	for (const checkout of [root, lineOf(env)?.repo]) {
		const id = checkout && existsSync(checkout) ? ownTaskId(checkout, env) : undefined;
		const record = id === undefined ? undefined : readRecord(checkout!, id, env);
		if (record) return { record, repo: mainCheckout(checkout!) };
	}
	return undefined;
}

/** Whether this session works on a Task that it started itself, so it is a part of no other work. */
function hasItsOwnWork(env: NodeJS.ProcessEnv): boolean {
	const line = lineOf(env);
	const record = line && lineRecord(line, env);
	return !!record && !record.header.starter && !record.header.thread;
}

/** Who has the work that this Task is a part of, in words; none for a Task that a session of the user's or a card started. */
function ownerOf({ record: { id, header: { thread, starter } }, repo }: LedTask, host: AgentHost | undefined, env: NodeJS.ProcessEnv): string | undefined {
	if (thread) return `the request session of thread ${thread}`;
	const key = taskProject(repo, env);
	const whole = scanRecords(repo, env).records.find(({ header: { parts = [] } }) => parts.some((part) => 'task' in part && part.task === id && (part.project ?? key) === key));
	if (whole) return `the session of Task ${whole.id}`;
	const session = host && liveSession(host.sessions(), host, starter, env);
	return session?.role === 'worker' || session?.role === 'orchestrator' ? `session ${session.id}` : undefined;
}

function ofWorker(part: PartKind, root: string | undefined, host: AgentHost | undefined, env: NodeJS.ProcessEnv): LedTask | undefined {
	const own = taskOfWorker(root, env);
	if (!own && part === 'request' && hasItsOwnWork(env)) return undefined;
	if (!own) throw new KalfaError('this worker session has no Task here to list the part in; run the command in the checkout that the session works in');
	const { id, header: { thread } } = requireOpen(own, 'worker').record;
	const owner = ownerOf(own, host, env);
	if (!owner) return own;
	const starts = thread ? `, which starts it with kalfa agents worker --for ${thread} or kalfa agents request new --for ${thread}` : ', which starts it';
	throw new KalfaError(`Task ${id} of this session is a part of other work, and a part starts no parts. Its owner is ${owner}: tell it what else there is to do in the close of Task ${id} (**Next:**, and **Done when:** not met where this work cannot end without it)${starts}`);
}

/** The open Task that a part which this session starts goes in; none in a session that is not started for one Task, whose workers and requests are no parts, and for the request of a worker that started its Task itself, with no branch. Refused, before anything is made, in a session that starts none. */
export function partsList(part: PartKind, root: string | undefined, host: AgentHost | undefined, env: NodeJS.ProcessEnv): LedTask | undefined {
	const role = taskRoleOf(env);
	if (!role) return undefined;
	return role === 'orchestrator' ? ofOrchestrator(env) : ofWorker(part, root, host, env);
}

/** The project a part that is a Task names, if any; a part from before 2026-12-13 names the folder. */
const projectOf = ({ project, repo }: Extract<WorkPart, { task: string }>): string | undefined => project ?? (repo && projectKey(repo));

const isSamePart = (a: WorkPart, b: WorkPart): boolean => ('task' in a ? 'task' in b && a.task === b.task && projectOf(a) === projectOf(b) : 'thread' in b && a.thread === b.thread);

/** The part a worker's Task is, in the main checkout `main` of its repository; it names the project where that is not the checkout of the owner's own record. */
export const taskPart = (own: LedTask, task: string, main: string): WorkPart => (samePath(main, own.repo) ? { task } : { task, project: projectKey(main) });

/** Whether the worker that has this Task leads it. */
export const isLed = ({ header: { parts } }: Pick<TaskRecord, 'header'>): boolean => !!parts?.length;

/** How a worker goes on that leads its Task: it is told so with its first part, and at each of its starts. */
export function leaderLine(record: Pick<TaskRecord, 'header'>): string {
	const own = taskBranches(record.header).length ? 'its own part itself, in its own worktree' : 'its own part itself, in the main checkout, where it changes no file';
	return `This worker leads its Task: it is the owner of the parts that it started, and it still does ${own}. Do not wait for a part in a turn: the result of a worker, a question of a part, and what comes back on a request, comes as a prompt of its own, and until then you can end your turn with the Task open. When the parts have ended, test the whole against the Done when line, then close the Task. A part starts no parts. The worker skill says how.`;
}

/** What the session start says to a worker that leads: that it does, and its parts with their state, where the brief that comes with it does not give them. */
export const leaderStart = (record: TaskRecord, root: string, hasBrief: boolean, hostOf: HostOf, env: NodeJS.ProcessEnv): string[] => [leaderLine(record), ...(hasBrief ? [] : partsInShort(record, root, env, hostOf))];

/** Adds `part` to the list, once; returns the lines that say so, and for the first one of a worker how it leads from now on. */
export function listPart({ record: { id }, repo }: LedTask, part: WorkPart, mode: WorkMode | undefined, env: NodeJS.ProcessEnv): string {
	let isFirst = false;
	const { header } = changeRecord(repo, id, env, `part ${'task' in part ? part.task : part.thread}`, (record) => {
		if (!record) throw new KalfaError(`no Task Record '${id}' in ${repo} to list the part in`);
		const { parts } = record.header;
		isFirst = !parts;
		return parts?.some((p) => isSamePart(p, part)) ? record : { ...record, header: { ...record.header, parts: [...(parts ?? []), part] } };
	});
	return [`Task ${id} lists it as a part.`, ...(isFirst ? [leaderLine({ header }), ...(mode ? [PARTS_AUTONOMOUS] : [])] : [])].join('\n');
}
