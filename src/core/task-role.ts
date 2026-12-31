// Which role the session of a Task has, a worker or an orchestrator (ADR 0005),
// for a program that is not that session. The record says it but in one case: a
// Task with a name and parts is an orchestrator's, or that of a worker that leads
// it. There the session that the record names says it, by its own environment or by
// the list of the session host.
import type { AgentHost } from './agent-host.ts';
import { TASK_ROLES, type TaskRole, taskRoleOf } from './agents.ts';
import { KalfaError } from './errors.ts';
import { hostSessionOf, isElsewhere, sameSession } from './host-session.ts';
import { namedRoles } from './own-task.ts';
import type { TaskRecord } from './task-record.ts';

const asTaskRole = (role: string | undefined): TaskRole | undefined => TASK_ROLES.find((each) => each === role);

function listedRole({ header: { session } }: TaskRecord, env: NodeJS.ProcessEnv, host: AgentHost | undefined): TaskRole | undefined {
	if (!host || session?.host !== host.name || isElsewhere(session, env)) return undefined;
	try {
		return asTaskRole(host.sessions().find(({ id }) => id === session.id)?.role);
	} catch (error) {
		if (error instanceof KalfaError) return undefined;
		throw error;
	}
}

/** The role of the session that has the Task; none for a Task that no other session started, and where nothing here says which of the two it is. The host is asked only for that. */
export function roleOfTask(record: TaskRecord, env: NodeJS.ProcessEnv, hostOf: () => AgentHost | undefined): TaskRole | undefined {
	const { session, starter, thread } = record.header;
	const [role, other] = namedRoles(record);
	if (!other) return role ?? (starter || thread ? 'worker' : undefined);
	return (sameSession(session, hostSessionOf(env)) ? taskRoleOf(env) : undefined) ?? listedRole(record, env, hostOf());
}
