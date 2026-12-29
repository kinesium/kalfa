// How a harness keeps to the contract, for whoever writes one: what it said it
// can, which events came from it, which did not though a Module here waits for
// them, and what kalfa refused.
import { activeModules } from '../core/listed-modules.ts';
import type { CoreEventName } from '../core/events.ts';
import { handlesEvent, isWakeOnly } from '../core/modules.ts';
import type { Registry } from '../core/registry.ts';
import { loadSettings } from '../core/settings.ts';
import { HARNESS_EVENTS } from './documents.ts';
import { knownHarness, type KnownHarness, RESOURCES } from './known-harness.ts';

export interface CheckLine {
	/** `ok`, `never` for what has not come, `asked` where a Module asks for it in the answer to another event, or `unused` where none here waits for it. */
	state: 'ok' | 'never' | 'asked' | 'unused';
	what: CoreEventName | typeof RESOURCES;
	/** The last day it came. */
	last?: string;
	/** The Modules that wait for it. */
	for: string[];
}

export interface HarnessCheck {
	name: string;
	known: KnownHarness;
	lines: CheckLine[];
	/** What the Modules here lose, since the harness does not say that it can. */
	lost: { module: string; capability: string; without: string }[];
	/** Everything that a Module here waits for has come, and nothing was refused after it. */
	passes: boolean;
}

/** Each harness needs these two, whatever Modules are on. */
const ALWAYS: ReadonlySet<string> = new Set([RESOURCES, 'session.start']);

/** The check of the harness `name`; none when it never asked kalfa anything on this machine. */
export function checkHarness(name: string, env: NodeJS.ProcessEnv, registry: Registry): HarnessCheck | undefined {
	const known = knownHarness(env, name);
	if (!known) return undefined;
	const context = { project: undefined, machine: loadSettings(env), env, duties: known.does };
	const { modules } = activeModules(registry, context);
	const lines = [RESOURCES, ...HARNESS_EVENTS].map((what): CheckLine => {
		const waiting = what === RESOURCES ? [] : modules.filter((module) => handlesEvent(module, what as CoreEventName, context));
		const isAsked = waiting.length > 0 && waiting.every((module) => isWakeOnly(module, what as CoreEventName, context));
		const last = known.came[what];
		const state = last ? 'ok' : isAsked ? 'asked' : waiting.length || ALWAYS.has(what) ? 'never' : 'unused';
		return { state, what: what as CheckLine['what'], ...(last && { last }), for: waiting.map((module) => module.name) };
	});
	const lost = modules.flatMap(({ name: module, manifest }) => (manifest?.needs ?? []).filter(({ capability }) => !known.can.has(capability)).map(({ capability, without }) => ({ module, capability, without })));
	const refusedLast = known.refused !== undefined && Object.values(known.came).every((day) => day <= known.refused!.at.slice(0, 10));
	return { name, known, lines, lost, passes: lines.every(({ state }) => state !== 'never') && !refusedLast };
}

