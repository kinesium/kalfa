// The harness whose agent runs this command. One with an Adapter shows itself in
// the environment by marks of its own; one that speaks the contract gives the two
// variables of the contract, and what it can is what it said last.
import type { Adapter } from '../adapters/adapter.ts';
import { knownHarness } from '../contract/known-harness.ts';
import type { EventSource } from '../core/run-event.ts';
import { HARNESS_ENV, HARNESS_SESSION_ENV } from '../core/session-env.ts';

export interface CurrentHarness extends EventSource {
	/** Its own id of the session, where it says that. */
	sessionId?: string;
}

/** None in a shell of the user. */
export function currentHarness(env: NodeJS.ProcessEnv, adapters: ReadonlyMap<string, Adapter>): CurrentHarness | undefined {
	const name = env[HARNESS_ENV];
	if (name) {
		const known = knownHarness(env, name);
		return { name, capabilities: known?.can ?? new Set(), duties: known?.does, sessionId: env[HARNESS_SESSION_ENV] || undefined };
	}
	const adapter = [...adapters.values()].find((each) => each.detect(env));
	return adapter && { name: adapter.name, capabilities: adapter.capabilities, usage: adapter.usage, sessionId: adapter.currentSession?.(env) };
}
