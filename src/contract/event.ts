// The events of the contract: a harness hands one in as a document, and gets the
// answer of the Modules as one. What it says of itself is kept
// (known-harness.ts), since the commands that an agent runs later have to know it.
import { existsSync, utimesSync } from 'node:fs';
import { CORE_EVENTS, type CoreEvent, type CoreEventName, type DispatchResult } from '../core/events.ts';
import type { HomeSyncOf } from '../core/home-sync.ts';
import type { Registry } from '../core/registry.ts';
import { repoRootOf } from '../core/project.ts';
import { runEvent } from '../core/run-event.ts';
import { HARNESS_ENV, HARNESS_SESSION_ENV } from '../core/session-env.ts';
import { typedMark, UNTYPED_PROMPT } from '../core/typed-prompt.ts';
import { wakePath } from '../core/wake.ts';
import { answerOf, type EventAnswer, type HarnessSaid, readEvent } from './documents.ts';
import { rememberHarness } from './known-harness.ts';
import { toJavaScript } from './pattern.ts';

/** The events that a Module waits for in the session of `event`. */
function wakesOf({ cwd, sessionId }: CoreEvent): CoreEventName[] {
	const root = repoRootOf(cwd);
	return root ? CORE_EVENTS.filter((name) => existsSync(wakePath(root, name, sessionId))) : [];
}

const untyped = new RegExp(toJavaScript(UNTYPED_PROMPT), 'u');

/** Marks when the user typed last, by which the sync knows which machine is in use; the shim does it for the hooks. */
function markTyped(event: CoreEvent, text: string, env: NodeJS.ProcessEnv): void {
	if (event.name !== 'prompt.submit' || !(event.typed ?? !untyped.test(text))) return;
	const mark = typedMark(env);
	if (existsSync(mark)) utimesSync(mark, new Date(), new Date());
}

export interface Answered {
	harness: HarnessSaid;
	answer: EventAnswer;
	/** What to run once the harness has the answer (`Background.given`). */
	given: DispatchResult['given'];
}

/** Answers the event in the document `text`. */
export async function answerEvent(text: string, env: NodeJS.ProcessEnv, registry: Registry, homeSyncOf?: HomeSyncOf): Promise<Answered> {
	const { harness, event } = readEvent(text);
	rememberHarness(env, harness, event.name);
	markTyped(event, text, env);
	const { name, can, does, cap } = harness;
	// The handlers find the session as a command of its agent does.
	const inSession = { ...env, [HARNESS_ENV]: name, ...(event.sessionId && { [HARNESS_SESSION_ENV]: event.sessionId }) };
	const result = await runEvent(event, { name, capabilities: can, duties: does, contextCap: cap }, { env: inSession, registry, homeSyncOf });
	return { harness, answer: answerOf(result, wakesOf(event)), given: result.given };
}
