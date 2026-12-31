// Which Task a session works on when no command names one. A session works in
// the checkout of its Task's branch, so the branch names the Task. Two kinds of
// session have a Task with a name and no branch (ADR 0005): an orchestrator,
// which changes no file, and a worker whose work has no file of the repository
// as its result (`kalfa agents worker --name`). They run in the main checkout beside
// other sessions, others of their own kind among them, so the branch there says
// nothing about their Task. Their line of work does (line-of-work.ts): the start
// writes it, it is kept by the host's id of the session, which a /clear and a
// Reset do not change, and it stays on the session's own Task whatever other Task
// the session writes to. The Task Record names that session too, for a program
// that has the record and looks for its session, as booster's view does.
// A worker can lead its Task: once it has started a part, the record lists it
// (`parts`), as an orchestrator's does from its start. A branch then says that a
// worker has the Task. With a name both can have it, and the record does not tell
// them apart: a session knows its own role, and for another one the session host
// says it (task-role.ts).
import { existsSync } from 'node:fs';
import { type TaskRole, taskRoleOf } from './agents.ts';
import { currentBranch, defaultBranch } from './git.ts';
import { type HostSession, hostSessionOf, isElsewhere, sameSession, sessionOfTag, sessionWords, workSessionOf } from './host-session.ts';
import { type LineOfWork, markLine, readLine, recentLines } from './line-of-work.ts';
import { lineChangedAt } from './memory/home.ts';
import { twoHomes } from './memory/homes.ts';
import { mainCheckout } from './private-dir.ts';
import { samePath } from './same-path.ts';
import { isConversation } from './session-env.ts';
import { taskBranches, type TaskRecord, taskIdOf } from './task-record.ts';
import { changeRecord, lastWrite, readRecord, scanRecords, taskStore } from './task-store.ts';

export const isOrchestrator = (env: NodeJS.ProcessEnv): boolean => taskRoleOf(env) === 'orchestrator';

/** The roles that the session of a Task with a name and no branch can have: both where it has a part, since a worker that leads has parts too; none for a Task that has a branch, or that no other session started. */
export function namedRoles({ header }: Pick<TaskRecord, 'header'>): readonly TaskRole[] {
	if (taskBranches(header).length) return [];
	if (header.parts) return header.parts.length ? ['orchestrator', 'worker'] : ['orchestrator'];
	return header.starter || header.thread ? ['worker'] : [];
}

/** Whether the Task has a name and no branch, so its session works in the main checkout. */
export const isNamed = (record: Pick<TaskRecord, 'header'>): boolean => namedRoles(record).length > 0;

/** Whether the Task that the line of work of this session names is its own named one. A line from before 2026-12-31 can name the Task of an orchestrator that a worker wrote to, and that record names another session here. */
function isOwnNamed(record: TaskRecord, role: TaskRole, env: NodeJS.ProcessEnv): boolean {
	const { parts, session } = record.header;
	const isOfOther = role === 'worker' && !!parts && !!session && !isElsewhere(session, env) && !sameSession(session, hostSessionOf(env));
	return namedRoles(record).includes(role) && !isOfOther;
}

/** The record that a line of work names; one that is gone or cannot be read counts as none. */
export function lineRecord({ repo, task }: Pick<LineOfWork, 'repo' | 'task'>, env: NodeJS.ProcessEnv): TaskRecord | undefined {
	try {
		return readRecord(repo, task, env);
	} catch {
		return undefined;
	}
}

const lineOf = (env: NodeJS.ProcessEnv): LineOfWork | undefined => {
	const session = workSessionOf(env);
	return session && readLine(env, session);
};

/** A Task with a name and no branch, and the main checkout its session works in. */
export interface NamedTask {
	record: TaskRecord;
	repo: string;
}

/** The named Task of the session this runs in, open or closed, in any folder; none when its line of work is gone or names another kind of Task. */
export function namedTask(env: NodeJS.ProcessEnv): NamedTask | undefined {
	const role = taskRoleOf(env);
	const line = role && lineOf(env);
	const record = line && lineRecord(line, env);
	return record && isOwnNamed(record, role, env) ? { record, repo: mainCheckout(line.repo) } : undefined;
}

/** Whether the branch of a checkout says nothing about the Task of the session this runs in, since that has a name. */
export const hasNamedTask = (env: NodeJS.ProcessEnv): boolean => isOrchestrator(env) || !!namedTask(env);

/** Whether the branch at `root` may name the Task of a session with no named Task: never an orchestrator's, nor a conversation's, which has none, and in the main checkout none of a worker that has lost its line of work, since it can be one with a name. */
const mayHaveBranch = (root: string, env: NodeJS.ProcessEnv): boolean => {
	if (isConversation(env)) return false;
	const role = taskRoleOf(env);
	return role === undefined || (role === 'worker' && (!!lineOf(env) || !samePath(root, mainCheckout(root))));
};

/** The open Task whose code is on `branch`: the one with the branch's own name, else the one last written. */
export function openTaskOn(root: string, branch: string, env: NodeJS.ProcessEnv): TaskRecord | undefined {
	const isOn = ({ header }: TaskRecord) => header.status === 'open' && taskBranches(header).includes(branch);
	const named = readRecord(root, taskIdOf(branch), env);
	if (named && isOn(named)) return named;
	return scanRecords(root, env).records.filter(isOn).sort((a, b) => lastWrite(b).getTime() - lastWrite(a).getTime())[0];
}

/** Whether the checkout of the line is still on the branch on which the session took the Task on by its name. */
const isTaken = ({ repo, takenOn }: Pick<LineOfWork, 'repo' | 'takenOn'>): boolean => takenOn !== undefined && takenOn === (currentBranch(repo) ?? null);

/** The line of work of a session with no role, while its Task is open and its folder there. */
function openLine(env: NodeJS.ProcessEnv): LineOfWork | undefined {
	const line = isConversation(env) || taskRoleOf(env) ? undefined : lineOf(env);
	return line && existsSync(line.repo) && lineRecord(line, env)?.header.status === 'open' ? line : undefined;
}

/**
 * The id of the Task this session works on in the repository at `root`: its
 * named Task, else the one it started or switched to on the branch that is
 * checked out, else the open one of that branch, else the one it wrote to last,
 * else the name of the branch, whether a record has it or not. None on the
 * default branch, where a Task has no name of a branch, on a detached HEAD or
 * outside git, or where the session's Task has a name and is not here.
 */
export function ownTaskId(root: string, env: NodeJS.ProcessEnv): string | undefined {
	const own = namedTask(env);
	if (own) return own.repo === mainCheckout(root) ? own.record.id : undefined;
	const line = openLine(env);
	if (line && samePath(line.repo, root) && isTaken(line)) return line.task;
	const branch = mayHaveBranch(root, env) ? currentBranch(root) : undefined;
	const written = line && samePath(mainCheckout(line.repo), mainCheckout(root)) ? line.task : undefined;
	const open = (branch && openTaskOn(root, branch, env)?.id) ?? written;
	if (open || !branch) return open;
	const id = taskIdOf(branch);
	return branch !== defaultBranch(root) || readRecord(root, id, env) ? id : undefined;
}

/** The open Task this session works on in the repository at `root`. */
export function ownOpenTask(root: string, env: NodeJS.ProcessEnv): TaskRecord | undefined {
	const id = ownTaskId(root, env);
	const record = id ? readRecord(root, id, env) : undefined;
	return record?.header.status === 'open' ? record : undefined;
}

/** The session on another machine that the record names for its Task: the one that has it, where it has a name, or the session that started its worker and gets the result. None on a machine that does not sync, which no such Task reaches. */
export function heldElsewhere({ header }: TaskRecord, env: NodeJS.ProcessEnv): (HostSession & { machine: string }) | undefined {
	const session = header.session ?? header.starter;
	return isElsewhere(session, env) && twoHomes(env) ? session : undefined;
}

/** Whether a line of work is of the Task in the repository at `main`: for one with a branch, only a line in a checkout on it, or of a session that took it on by its name, since any session can write to the Task from another one. */
export function isLineOf({ id, header }: TaskRecord, main: string, line: Pick<LineOfWork, 'task' | 'repo' | 'takenOn'>): boolean {
	if (line.task !== id || !existsSync(line.repo) || !samePath(mainCheckout(line.repo), main)) return false;
	return !taskBranches(header).length || taskBranches(header).includes(currentBranch(line.repo) ?? '') || isTaken(line);
}

/** A Task that went on on another machine. */
export interface Moved {
	to: string;
	/** Since when that machine has it: of an open Task, where the history of the home says so. */
	since?: string;
	/** The session here that had it before. */
	session: HostSession;
}

/** When `machine` came into the header of the record as the one that has the open Task; the line is indented there, under a session. Not for a closed one: they stay for long, and each look goes back through the history. */
function heldSince({ path, header }: TaskRecord, machine: string, root: string, env: NodeJS.ProcessEnv): string | undefined {
	const { layer } = taskStore(root, env);
	return layer && header.status === 'open' ? lineChangedAt(layer.home, path, `^  machine: "?${machine}"?$`) : undefined;
}

/** For a Task of the repository at `root` that a session on another machine has: that machine, and the session here that had it before. None for a Task that never was in work here. */
export function movedFrom(record: TaskRecord, root: string, env: NodeJS.ProcessEnv): Moved | undefined {
	const held = heldElsewhere(record, env);
	const [line] = held ? recentLines(env, 1, (each) => isLineOf(record, mainCheckout(root), each)) : [];
	const session = line && sessionOfTag(line.session, env);
	return held && session ? { to: held.machine, since: heldSince(record, held.machine, root, env), session } : undefined;
}

/** Names `session` in the record of the named Task `task` as the one that has it. */
export function nameSession(root: string, task: string, session: HostSession, env: NodeJS.ProcessEnv): void {
	if (sameSession(readRecord(root, task, env)?.header.session, session)) return;
	changeRecord(root, task, env, `held by ${sessionWords(session)}`, (record) => record && { ...record, header: { ...record.header, session } });
}

/** Whether a session with no named Task works on `record` from now on, a Task it wrote to: an orchestrator lost its line, so only one of its kind can be its own, and a worker takes one with a name only when the record names it. */
function mayBecomeOwn(record: TaskRecord | undefined, env: NodeJS.ProcessEnv): boolean {
	if (isConversation(env)) return false;
	const role = taskRoleOf(env);
	if (role === 'orchestrator') return !!record && namedRoles(record).includes(role);
	return role !== 'worker' || !record || !isNamed(record) || sameSession(record.header.session, hostSessionOf(env));
}

/** Makes a Task that this session starts, switches to or opens again its own, for as long as its checkout stays on the branch. */
export const takeOn = (env: NodeJS.ProcessEnv, root: string, task: string): void => markWork(env, root, task, currentBranch(root) ?? null);

/** Marks a word on a Task in passing: a session that took another one on by its name keeps that. */
export function markWord(env: NodeJS.ProcessEnv, root: string, task: string): void {
	const line = openLine(env);
	if (!line || line.task === task || !isTaken(line)) markWork(env, root, task);
}

/** Moves this session's line of work to the Task it wrote to. That of a session with a named Task stays on this one, and a session that lost the line gets it back from its Task; the record names the session then. A Task that the user took to another machine stays there, also when the session it had here still writes to it. */
export function markWork(env: NodeJS.ProcessEnv, root: string, task: string, takenOn?: string | null): void {
	const own = namedTask(env);
	const record = readRecord(root, task, env);
	const isOwn = own ? own.record.id === task && own.repo === mainCheckout(root) : mayBecomeOwn(record, env);
	if (!isOwn) return;
	const role = taskRoleOf(env);
	const session = hostSessionOf(env);
	if (record && role && namedRoles(record).includes(role) && session && !heldElsewhere(record, env)) nameSession(root, task, session, env);
	const line = lineOf(env);
	const kept = line && line.task === task && samePath(line.repo, root) ? line.takenOn : undefined;
	markLine(env, { task, repo: root, takenOn: takenOn === undefined ? kept : takenOn });
}
