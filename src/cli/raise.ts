// Raises a Core event from the CLI (`section.close`, `task.close`): the agent
// runs a kalfa command, so the harness, and the session when the harness says
// which, are found from the environment.
import type { Adapter } from '../adapters/adapter.ts';
import type { Capability } from '../core/capabilities.ts';
import { dispatch } from '../core/dispatcher.ts';
import type { CoreEvent, DispatchResult } from '../core/events.ts';
import type { Project } from '../core/project.ts';
import type { Registry } from '../core/registry.ts';
import { loadSettings } from '../core/settings.ts';
import { currentHarness } from './current-harness.ts';
import type { Io } from './io.ts';

type Payload = CoreEvent extends infer E ? (E extends CoreEvent ? Omit<E, 'harness' | 'cwd'> : never) : never;

export async function raise(payload: Payload, project: Project, io: Io, adapters: ReadonlyMap<string, Adapter>, registry: Registry): Promise<DispatchResult> {
	const { name = 'cli', capabilities = new Set<Capability>(), duties, usage, sessionId } = currentHarness(io.env, adapters) ?? {};
	const transcript = sessionId ? usage?.transcriptOf(io.env, sessionId) : undefined;
	const event = { ...payload, harness: name, cwd: io.cwd, ...(sessionId && { sessionId }), ...(transcript && { transcript }) } as CoreEvent;
	return dispatch(event, registry, { project, machine: loadSettings(io.env), env: io.env, capabilities, duties, usage });
}

/** Prints what the handlers said: context for the agent on stdout, notices on stderr. */
export function report(result: DispatchResult, io: Io): void {
	for (const text of result.context) io.out(text);
	for (const text of result.notice) io.err(text);
	for (const given of result.given) given();
}
