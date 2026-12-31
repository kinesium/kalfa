// The environment variables by which a session knows what it is: who hosts it,
// and for what it was started. The session host gives them to the harness, and
// they reach the agent's commands from there.

/** The program of the session host that answers the host part of the contract (src/contract/host.ts), and its own id of the session. */
export const HOST_ENV = 'KALFA_HOST';
export const HOST_SESSION_ENV = 'KALFA_SESSION';

/** A harness that speaks the contract, and its own id of the session: it gives both to the commands of its agent (src/contract/resources.ts). */
export const HARNESS_ENV = 'KALFA_HARNESS';
export const HARNESS_SESSION_ENV = 'KALFA_HARNESS_SESSION';

/** The environment of an event as a command of the session's agent has it. */
export const sessionEnv = (env: NodeJS.ProcessEnv, harness: string, sessionId: string | undefined): NodeJS.ProcessEnv => ({ ...env, [HARNESS_ENV]: harness, ...(sessionId && { [HARNESS_SESSION_ENV]: sessionId }) });

export const AGENT_ENV = 'KALFA_AGENT';
export const ROLE_ENV = 'KALFA_AGENT_ROLE';
export const PLACE_ENV = 'KALFA_PLACE';

export const CONVERSATION = 'conversation';

/**
 * What a session can be to its Agent (ROLE_ENV).
 * main: the Agent's way in for the user, kept live by its session host; orchestrator: one piece of the
 * user's work with several parts; request: one session per request thread; worker: a session for one Task, of a
 * thread or of the session that started it; conversation: a talk with the user about one subject, of no Agent.
 * modules/agents starts all but the first and the last.
 */
export const ROLES = ['main', 'orchestrator', 'request', 'worker', CONVERSATION] as const;
export type Role = (typeof ROLES)[number];

export const isConversation = (env: NodeJS.ProcessEnv): boolean => env[ROLE_ENV] === CONVERSATION;

export const isSharedConversation = (env: NodeJS.ProcessEnv): boolean => isConversation(env) && env[PLACE_ENV] === 'shared';
