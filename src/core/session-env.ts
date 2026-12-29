export const AGENT_ENV = 'KALFA_AGENT';
export const ROLE_ENV = 'KALFA_AGENT_ROLE';
export const PLACE_ENV = 'KALFA_PLACE';

export const CONVERSATION = 'conversation';

export const isConversation = (env: NodeJS.ProcessEnv): boolean => env[ROLE_ENV] === CONVERSATION;

export const isSharedConversation = (env: NodeJS.ProcessEnv): boolean => isConversation(env) && env[PLACE_ENV] === 'shared';
