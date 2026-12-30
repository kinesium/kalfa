// The sessions in work on this machine, for what it says of itself to the
// others (machines.ts): the live worker, request and orchestrator sessions whose
// Task is open or whose request thread has not ended. Nothing of a Local project
// is among them, and nothing says that there are more.
import { existsSync } from 'node:fs';
import { agentHostOf, type HostAgentSession, type HostOf } from '../../src/core/agent-host.ts';
import { KalfaError } from '../../src/core/errors.ts';
import { currentBranch } from '../../src/core/git.ts';
import { type HostSession, sessionHere } from '../../src/core/host-session.ts';
import { readLine } from '../../src/core/line-of-work.ts';
import { heldElsewhere } from '../../src/core/own-task.ts';
import { projectKey } from '../../src/core/memory/home.ts';
import { type TwoHomes, twoHomes } from '../../src/core/memory/homes.ts';
import { repoRootOf } from '../../src/core/project.ts';
import { listShares } from '../../src/core/sync-list.ts';
import { taskIdOf } from '../../src/core/task-record.ts';
import { readRecord } from '../../src/core/task-store.ts';
import { isLive, isOn, isWorkedBy, scanThreads, type Thread } from '../agents/api.ts';
import type { SessionsDoing, WorkSession } from './machines.ts';

/** The project of the repository around `dir`, when it is a Shared one. */
function sharedProject({ list }: TwoHomes, dir: string): { root: string; project: string } | undefined {
	const root = existsSync(dir) ? repoRootOf(dir) : undefined;
	const project = root && projectKey(root);
	return project && listShares(list, project) ? { root, project } : undefined;
}

/** The open Task of the session: that of its line of work, else the one of its branch. */
function openTask(env: NodeJS.ProcessEnv, homes: TwoHomes, session: HostSession, dir: string): Pick<WorkSession, 'project' | 'task'> | undefined {
	const line = readLine(env, session);
	const place = sharedProject(homes, line && existsSync(line.repo) ? line.repo : dir);
	if (!place) return undefined;
	const branch = currentBranch(place.root);
	const task = line?.task ?? (branch ? taskIdOf(branch) : undefined);
	const record = task ? readRecord(place.root, task, env) : undefined;
	// A session that stayed open after its Task went on on another machine has no work any more.
	return record?.header.status === 'open' && !heldElsewhere(record, env) ? { project: place.project, task: record.id } : undefined;
}

function workOf(env: NodeJS.ProcessEnv, homes: TwoHomes, host: HostSession['host'], threads: readonly Thread[], { id, dir, role }: HostAgentSession): WorkSession[] {
	const session = sessionHere(host, id, env);
	if (role === 'worker' || role === 'orchestrator') {
		const task = openTask(env, homes, session, dir);
		return task ? [{ role, host, id, ...task }] : [];
	}
	const on = role === 'request' ? threads.filter((thread) => isOn(thread, session)) : [];
	// One whose own thread has ended still lives until the user has seen that, and can have asked in a live one.
	const place = on.some((thread) => isWorkedBy(thread, session)) ? sharedProject(homes, dir) : undefined;
	return place ? [{ role: 'request', host, id, project: place.project, threads: on.map((thread) => thread.id).sort() }] : [];
}

/** The sessions in work, and what each one does as far as the host says it. */
export interface WorkHere {
	sessions: WorkSession[];
	doing: SessionsDoing;
}

/** They by their ids, so the same work reads the same; none at all, and not an empty list, when the session host does not answer. */
export function workHere(env: NodeJS.ProcessEnv, hostOf: HostOf = agentHostOf): WorkHere | undefined {
	const homes = twoHomes(env);
	const host = hostOf(env);
	if (!homes || !host) return { sessions: [], doing: {} };
	let sessions: HostAgentSession[];
	try {
		sessions = host.sessions();
	} catch (error) {
		if (error instanceof KalfaError) return undefined;
		throw error;
	}
	// The threads of the Shared home are between two Shared projects; one of the Local home is not looked at.
	const threads = scanThreads([homes.shared]).threads.filter(isLive);
	const inWork = sessions.flatMap((session) => workOf(env, homes, host.name, threads, session)).sort((a, b) => (a.id < b.id ? -1 : 1));
	const doingOf = new Map(sessions.map(({ id, doing }) => [id, doing]));
	return { sessions: inWork, doing: Object.fromEntries(inWork.flatMap(({ id }) => (doingOf.get(id) ? [[id, doingOf.get(id)!]] : []))) };
}
