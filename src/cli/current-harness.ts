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

/** The environment with the two variables of the contract, also in a harness with an Adapter, so whatever asks for the session finds it in one place. */
export function inHarness(env: NodeJS.ProcessEnv, adapters: ReadonlyMap<string, Adapter>): NodeJS.ProcessEnv {
	if (env[HARNESS_ENV]) return env;
	const adapter = [...adapters.values()].find((each) => each.detect(env));
	const sessionId = adapter?.currentSession?.(env);
	return adapter ? { ...env, [HARNESS_ENV]: adapter.name, ...(sessionId && { [HARNESS_SESSION_ENV]: sessionId }) } : env;
}

/** None in a shell of the user. */
export function currentHarness(given: NodeJS.ProcessEnv, adapters: ReadonlyMap<string, Adapter>): CurrentHarness | undefined {
	const env = inHarness(given, adapters);
	const name = env[HARNESS_ENV];
	if (!name) return undefined;
	const sessionId = env[HARNESS_SESSION_ENV] || undefined;
	const adapter = adapters.get(name);
	if (adapter) return { name, capabilities: adapter.capabilities, usage: adapter.usage, sessionId };
	const known = knownHarness(env, name);
	return { name, capabilities: known?.can ?? new Set(), duties: known?.does, sessionId };
}
