// Whether the work of a session that still lives is over (ADR 0005, amended
// 2026-12-30). The session host keeps a session whose Task was closed, or whose
// request thread has ended, until the user has seen the report, asleep or not.
// Such a session does no more work: a result or a nudge for it goes where that of
// a session that has ended goes, and it stands in the way of no other work. The
// records say it, so a Task that is opened again makes its session count again.
// A session whose Task is not known counts as one at work.
import { existsSync } from 'node:fs';
import type { AgentHost, HostAgentSession } from '../../src/core/agent-host.ts';
import { agentNamed, readRegistries } from '../../src/core/agents.ts';
import { KalfaError } from '../../src/core/errors.ts';
import { currentBranch } from '../../src/core/git.ts';
import { sessionHere } from '../../src/core/host-session.ts';
import { readLine } from '../../src/core/line-of-work.ts';
import { allHomes } from '../../src/core/memory/homes.ts';
import { namedRole, openTaskOn } from '../../src/core/own-task.ts';
import { liveOrArchivedRecord } from '../../src/core/task-store.ts';
import { isLive, isWorkedBy, scanThreads } from './threads.ts';

/** The checkout of the Agent's repository, for a worker whose own worktree is gone. */
function storeOf({ agent: name }: HostAgentSession, host: AgentHost, env: NodeJS.ProcessEnv): string | undefined {
	const store = name && agentNamed(readRegistries(allHomes(env)), name)?.store;
	return store ? host.folderOf(store) : undefined;
}

function isTaskOver(session: HostAgentSession, host: AgentHost, env: NodeJS.ProcessEnv): boolean {
	const line = readLine(env, sessionHere(host.name, session.id, env));
	if (!line) return false;
	const hasCheckout = existsSync(line.repo);
	const root = hasCheckout ? line.repo : storeOf(session, host, env);
	const record = root && liveOrArchivedRecord(root, line.task, env);
	if (!root || !record || record.header.status === 'open') return false;
	// A worker on a branch can have written last to another Task than its own.
	const branch = hasCheckout && !namedRole(record) ? currentBranch(root) : undefined;
	return !branch || !openTaskOn(root, branch, env);
}

/** `during`: a thread whose end the session is told of now, so it still counts. */
function areThreadsOver({ id }: HostAgentSession, host: AgentHost, env: NodeJS.ProcessEnv, during?: string): boolean {
	const own = scanThreads(allHomes(env)).threads.filter((thread) => isWorkedBy(thread, sessionHere(host.name, id, env)));
	return own.length > 0 && !own.some((thread) => isLive(thread) || thread.id === during);
}

/** Whether the work that `session` was started for is over. A session that the user talks to has no such work. */
export function isWorkOver(session: HostAgentSession, host: AgentHost, env: NodeJS.ProcessEnv, during?: string): boolean {
	try {
		if (session.role === 'request') return areThreadsOver(session, host, env, during);
		return (session.role === 'worker' || session.role === 'orchestrator') && isTaskOver(session, host, env);
	} catch (error) {
		if (error instanceof KalfaError) return false;
		throw error;
	}
}

/** Whether `session` is over and in no turn, so what changes in its checkout is not in its way. */
export const isFinished = (session: HostAgentSession, host: AgentHost, env: NodeJS.ProcessEnv): boolean => (session.ended || !session.doing || session.doing === 'idle') && isWorkOver(session, host, env);
