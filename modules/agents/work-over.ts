// Whether the work of a session that still lives is over (ADR 0005, amended
// 2026-12-30). The session host keeps a session whose Task was closed, or whose
// request thread has ended, until the user has seen the report, asleep or not.
// Such a session does no more work: a result or a nudge for it goes where that of
// a session that has ended goes, and it stands in the way of no other work. The
// records say it, so a Task that is opened again makes its session count again.
// Its line of work names the Task of a session, and is gone 14 days after its last
// write; the records, the branch and the folder of its worktree name it then.
// A session whose Task is not known counts as one at work.
import { existsSync } from 'node:fs';
import type { AgentHost, HostAgentSession } from '../../src/core/agent-host.ts';
import { agentNamed, readRegistries } from '../../src/core/agents.ts';
import { KalfaError } from '../../src/core/errors.ts';
import { currentBranch } from '../../src/core/git.ts';
import { sameSession, sessionHere } from '../../src/core/host-session.ts';
import { readLine } from '../../src/core/line-of-work.ts';
import { allHomes } from '../../src/core/memory/homes.ts';
import { isLineOf, isNamed, openTaskOn } from '../../src/core/own-task.ts';
import { mainCheckout } from '../../src/core/private-dir.ts';
import { repoRootOf } from '../../src/core/project.ts';
import { samePath } from '../../src/core/same-path.ts';
import { taskBranches, type TaskRecord } from '../../src/core/task-record.ts';
import { liveAndArchivedRecords, liveOrArchivedRecord } from '../../src/core/task-store.ts';
import { worktreePath } from '../../src/core/worktree.ts';
import { isLive, isWorkedBy, scanThreads } from './threads.ts';

/** The checkout of the Agent's repository, for a worker whose own worktree is gone. */
function storeOf({ agent: name }: HostAgentSession, host: AgentHost, env: NodeJS.ProcessEnv): string | undefined {
	const store = name && agentNamed(readRegistries(allHomes(env)), name)?.store;
	return store ? host.folderOf(store) : undefined;
}

function tasksWithoutLine(session: HostAgentSession, host: AgentHost, env: NodeJS.ProcessEnv): TaskRecord[] {
	const root = existsSync(session.dir) ? repoRootOf(session.dir) : storeOf(session, host, env);
	if (!root) return [];
	const main = mainCheckout(root);
	const branch = session.role === 'worker' && !samePath(root, main) ? currentBranch(root) : undefined;
	const named = sessionHere(host.name, session.id, env);
	return liveAndArchivedRecords(root, env).filter(
		({ id, header }) => sameSession(header.session, named) || (branch !== undefined && taskBranches(header).includes(branch)) || samePath(worktreePath(main, id), session.dir),
	);
}

function isOverWithoutLine(session: HostAgentSession, host: AgentHost, env: NodeJS.ProcessEnv): boolean {
	const own = tasksWithoutLine(session, host, env);
	return own.length > 0 && own.every(({ header }) => header.status !== 'open');
}

function isTaskOver(session: HostAgentSession, host: AgentHost, env: NodeJS.ProcessEnv): boolean {
	const line = readLine(env, sessionHere(host.name, session.id, env));
	if (!line) return isOverWithoutLine(session, host, env);
	const hasCheckout = existsSync(line.repo);
	const root = hasCheckout ? line.repo : storeOf(session, host, env);
	const record = root && liveOrArchivedRecord(root, line.task, env);
	if (!root || !record || record.header.status === 'open') return false;
	// A worker on a branch can have written last to another Task than its own.
	const branch = hasCheckout && !isNamed(record) ? currentBranch(root) : undefined;
	return !branch || !openTaskOn(root, branch, env);
}

/** `during`: a thread whose end the session is told of now, so it still counts. */
function areThreadsOver({ id }: HostAgentSession, host: AgentHost, env: NodeJS.ProcessEnv, during?: string): boolean {
	const own = scanThreads(allHomes(env)).threads.filter((thread) => isWorkedBy(thread, sessionHere(host.name, id, env)));
	return own.length > 0 && !own.some((thread) => isLive(thread) || thread.id === during);
}

function unlessUnreadable(isSo: () => boolean): boolean {
	try {
		return isSo();
	} catch (error) {
		if (error instanceof KalfaError) return false;
		throw error;
	}
}

const hasTaskRole = ({ role }: HostAgentSession): boolean => role === 'worker' || role === 'orchestrator';

/** Whether the work that `session` was started for is over. A session that the user talks to has no such work. */
export function isWorkOver(session: HostAgentSession, host: AgentHost, env: NodeJS.ProcessEnv, during?: string): boolean {
	return unlessUnreadable(() => (session.role === 'request' ? areThreadsOver(session, host, env, during) : hasTaskRole(session) && isTaskOver(session, host, env)));
}

/** Whether `session` is over and in no turn, so what changes in its checkout is not in its way. */
export const isFinished = (session: HostAgentSession, host: AgentHost, env: NodeJS.ProcessEnv): boolean => (session.ended || !session.doing || session.doing === 'idle') && isWorkOver(session, host, env);

export function hasFinishedTask(session: HostAgentSession, { task, main }: { task: string; main: string }, host: AgentHost, env: NodeJS.ProcessEnv): boolean {
	if (!hasTaskRole(session) || !isWorkOver(session, host, env)) return false;
	return unlessUnreadable(() => {
		const record = liveOrArchivedRecord(main, task, env);
		if (!record) return false;
		const line = readLine(env, sessionHere(host.name, session.id, env));
		return (!!line && isLineOf(record, main, line)) || tasksWithoutLine(session, host, env).some(({ path }) => samePath(path, record.path));
	});
}
