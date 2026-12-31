import type { HostOf } from '../../src/core/agent-host.ts';
import type { Role } from '../../src/core/agents.ts';
import { ownerHere } from '../../src/core/delegation.ts';
import type { EventOf, HandlerResult } from '../../src/core/events.ts';
import type { HandlerContext } from '../../src/core/modules.ts';
import type { WorkMode } from '../../src/core/work-mode.ts';

const OWNER_ROLES: readonly Role[] = ['worker', 'orchestrator', 'request'];

export const ownsParts = (role: string | undefined): boolean => OWNER_ROLES.some((each) => each === role);

const QUESTION = 'with its background, the options and your recommendation';
const NEVER = 'Never send the user to another session.';
const OWN_YES = "A step that needs the user's own yes, such as a release or an install";

export const partLines = (mode?: WorkMode): string[] => [
	`This work is a part, and the session that started it is its owner, which you ask in place of the user: end your turn with the question as its last paragraph, ${QUESTION}, and use no question tool. The owner gets it and answers with a prompt. ${NEVER} ${OWN_YES}, is the owner's to do after that yes, so name it and leave it. Once the owner has ended, what is the user's to say is asked here as in other work.`,
	...(mode ? ['A question to the owner is none to the user, so an autonomous Task allows it: decide yourself what you can, and the owner answers the rest with its own recommendation.'] : []),
];

export const requestPartLine = (thread: string): string =>
	`The session that asked leads the work that this request is a part of, so ask it in place of the user: kalfa agents request ask ${thread}, ${QUESTION}. ${NEVER} ${OWN_YES}, is for that session to do after that yes, so name it in your answer and leave it. Once that session has ended, what is the user's to say is asked here.`;

const refusal = (tool: string): string =>
	`kalfa agents refused: this work is a part of another session's, its owner, so a question goes to the owner and not to the user (${tool}). End your turn with the question as its last paragraph, ${QUESTION}, and write the question itself as a sentence with a question mark. The owner gets it and answers with a prompt. ${NEVER} Do not ask them another way.`;

export const refuseQuestion =
	(hostOf?: HostOf) =>
	({ tool }: EventOf<'question.before'>, { env }: HandlerContext): HandlerResult | undefined =>
		ownerHere(env, hostOf) ? { block: refusal(tool) } : undefined;
