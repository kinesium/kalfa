// The environment variables by which a session knows what it is: who hosts it,
// and for what it was started. The session host gives them to the harness, and
// they reach the agent's commands from there.

/** The program of the session host that answers the host part of the contract (src/contract/host.ts), and its own id of the session. */
export const HOST_ENV = 'KALFA_HOST';
export const HOST_SESSION_ENV = 'KALFA_SESSION';

export const AGENT_ENV = 'KALFA_AGENT';
export const ROLE_ENV = 'KALFA_AGENT_ROLE';
export const PLACE_ENV = 'KALFA_PLACE';

export const CONVERSATION = 'conversation';

export const isConversation = (env: NodeJS.ProcessEnv): boolean => env[ROLE_ENV] === CONVERSATION;

export const isSharedConversation = (env: NodeJS.ProcessEnv): boolean => isConversation(env) && env[PLACE_ENV] === 'shared';
