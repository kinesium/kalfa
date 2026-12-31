// Which sessions give their work away (ADR 0005, amended 2026-12-14). One
// session is the user's first interface, an Agent's main session or one they
// opened with no role in a repository an Agent owns, and it is always free for
// them: it does little work itself, and everything else, whatever its kind, goes
// to a worker session (`kalfa agents worker`, modules/agents). This holds only where
// `kalfa agents worker` can run: in a session of the host that starts workers
// (booster, Casterm), with the agents Module on. Elsewhere, as in Herdr or a plain
// terminal, the session does the work itself. A request session gives its
// thread's larger work to workers by its own rule, and an orchestrator session its
// Task's parts; a worker does its work itself and starts only a second part of it.
// Which sessions the user talks to is a rule of its own here, the one
// place that says it, for the session this runs in and for a live session of
// the host: the agents Module types nothing into them. The result of work that
// ended waits there for the user's next prompt (waiting-results.ts), and no nudge
// goes there. The user also talks with a worker, on its design or its plan, and
// with an orchestrator. Results and nudges still go to these as plain prompts,
// but the meter's idle guard (modules/meter) lets the user's words pass in
// them as well. A conversation is a talk with the user too, but of no Agent:
// it starts no workers, and what comes back on its requests waits in the same
// way (modules/agents/conversation.ts).
import { agentHostOf, type HostAgentSession, type HostOf, hostWithin } from './agent-host.ts';
import { type SessionAgent, sessionAgent, taskRoleOf } from './agents.ts';
import { hostSessionOf } from './host-session.ts';
import { projectKey } from './memory/home.ts';
import { placeOf } from './memory/homes.ts';
import { sessionContext } from './memory/session-layers.ts';
import { isModuleOn } from './listed-modules.ts';
import type { DispatchContext } from './modules.ts';
import { repoRootOf } from './project.ts';
import { AGENT_ENV, CONVERSATION, isConversation, ROLE_ENV } from './session-env.ts';

/** The Module that starts worker sessions. */
const WORKER_MODULE = 'agents';

/** The rule: the user talks to an Agent's main session, and to one of an Agent with no role. */
const isWithOperator = (agent: SessionAgent | undefined): boolean => !!agent && (!agent.role || agent.role === 'main');

/** Whether the host of Agents runs the session this runs in. */
function isHosted(env: NodeJS.ProcessEnv, hostOf: HostOf): boolean {
	const session = hostSessionOf(env);
	return !!session && session.host === hostOf(env)?.name;
}

/** Whether the user talks to the session this runs in: only in the host of Agents. */
export const isOperatorSession = ({ project, env }: Pick<DispatchContext, 'project' | 'env'>, hostOf: HostOf = agentHostOf): boolean => isWithOperator(sessionContext(env, project).agent) && isHosted(env, hostOf);

/** Whether the session this runs in waits for the user's words: one they talk to, a conversation, and a worker or an orchestrator, which asks them in its own session. */
export const hearsOperator = (context: Pick<DispatchContext, 'project' | 'env'>, hostOf: HostOf = agentHostOf): boolean => (taskRoleOf(context.env) || isConversation(context.env) ? isHosted(context.env, hostOf) : isOperatorSession(context, hostOf));

const OWNER_MS = 2_000;

export function ownerHere(env: NodeJS.ProcessEnv, hostOf: HostOf = hostWithin(OWNER_MS)): string | undefined {
	const session = hostSessionOf(env);
	if (!session) return undefined;
	try {
		const host = hostOf(env);
		return host?.name === session.host ? host.sessions().find(({ id }) => id === session.id)?.owner : undefined;
	} catch {
		return undefined;
	}
}

/** Whether the user talks to `session`, a live one of the host, by the Agent and role the host gave it and the folder it runs in; `env` finds the registry. In a shell no agent listens. */
export function isOperatorHostSession(session: HostAgentSession, env: NodeJS.ProcessEnv): boolean {
	if (session.shell) return false;
	if (session.role === CONVERSATION) return true;
	const root = repoRootOf(session.dir);
	const given = { [AGENT_ENV]: session.agent, [ROLE_ENV]: session.role };
	const key = root ? projectKey(root) : undefined;
	return isWithOperator(sessionAgent(placeOf(env, key).reads, given, key).agent);
}

/** Whether this session is the user's first interface to its Agent: the main session, or one with no role in the Agent's repository. */
export function isFirstInterface(context: Pick<DispatchContext, 'project' | 'env'>, hostOf: HostOf = agentHostOf): boolean {
	const { agent } = sessionContext(context.env, context.project);
	return (agent?.role === 'main' || agent?.by === 'owner') && isOperatorSession(context, hostOf);
}

/** Whether this session gives its work to worker sessions instead of doing it. */
export function delegatesWork(context: Pick<DispatchContext, 'project' | 'machine' | 'env'>, hostOf: HostOf = agentHostOf): boolean {
	return isModuleOn(WORKER_MODULE, context) && isFirstInterface(context, hostOf);
}
