// How a harness or a session host keeps to the contract, for whoever writes one.
// Of a harness it is known what it said it can, which events came from it, which
// did not though a Module here waits for them, and what kalfa refused. A host is
// asked its verbs.
import type { HostAgentSession } from '../core/agent-host.ts';
import { KalfaError } from '../core/errors.ts';
import { hostNameOf } from '../core/host-session.ts';
import { activeModules } from '../core/listed-modules.ts';
import type { CoreEventName } from '../core/events.ts';
import { handlesEvent, isForOtherRoles, isWakeOnly } from '../core/modules.ts';
import type { Registry } from '../core/registry.ts';
import { loadSettings } from '../core/settings.ts';
import { HARNESS_EVENTS } from './documents.ts';
import { contractHost, hostExec, type HostVerb } from './host.ts';
import { knownHarness, type KnownHarness, RESOURCES } from './known-harness.ts';

export interface CheckLine {
	/** `ok`, `never` for what has not come, `asked` where a Module asks for it in the answer to another event, or `unused` where none here waits for it in every session. */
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
		const waiting = what === RESOURCES ? [] : modules.filter((module) => handlesEvent(module, what as CoreEventName, context) && !isForOtherRoles(module, what as CoreEventName));
		const isAsked = waiting.length > 0 && waiting.every((module) => isWakeOnly(module, what as CoreEventName, context));
		const last = known.came[what];
		const state = last ? 'ok' : isAsked ? 'asked' : waiting.length || ALWAYS.has(what) ? 'never' : 'unused';
		return { state, what: what as CheckLine['what'], ...(last && { last }), for: waiting.map((module) => module.name) };
	});
	const lost = modules.flatMap(({ name: module, manifest }) => (manifest?.needs ?? []).filter(({ capability }) => !known.can.has(capability)).map(({ capability, without }) => ({ module, capability, without })));
	const refusedLast = known.refused !== undefined && Object.values(known.came).every((day) => day <= known.refused!.at.slice(0, 10));
	return { name, known, lines, lost, passes: lines.every(({ state }) => state !== 'never') && !refusedLast };
}


export interface HostCheck {
	host: string;
	/** What was asked, and what came of it. */
	lines: { verb: HostVerb; problem?: string; said?: string }[];
	passes: boolean;
}

const CHECK_AGENT = 'check';
const CHECK_PROMPT = 'This session only checks its host. Answer with the one word ok, and do nothing else.';

/** Asks the host `program` for its sessions, and with `start` starts one in `cwd`, looks for it and closes it again. */
export function checkHost(program: string, { start, cwd }: { start: boolean; cwd: string }, env: NodeJS.ProcessEnv): HostCheck {
	const name = hostNameOf(program);
	const host = contractHost(name, hostExec(program), env);
	const lines: HostCheck['lines'] = [];
	const attempt = <T>(verb: HostVerb, run: () => T, say: (value: T) => string): T | undefined => {
		try {
			const value = run();
			lines.push({ verb, said: say(value) });
			return value;
		} catch (error) {
			if (!(error instanceof KalfaError)) throw error;
			lines.push({ verb, problem: error.message });
			return undefined;
		}
	};
	attempt('sessions', () => host.sessions(), (sessions) => `${sessions.length} live`);
	const id = start ? attempt('start', () => host.start(cwd, CHECK_AGENT, 'worker', CHECK_PROMPT), (started) => `session ${started}`) : undefined;
	if (id !== undefined) {
		const listed = (sessions: readonly HostAgentSession[]) => sessions.find((session) => session.id === id);
		const seen = attempt('sessions', () => listed(host.sessions()), (session) => (session ? 'the new session is listed' : ''));
		const last = lines.at(-1)!;
		if (!last.problem && !seen) last.problem = `it lists no session ${id}, which it just started`;
		else if (seen && (seen.agent !== CHECK_AGENT || seen.role !== 'worker')) last.problem = `its session ${id} has not the agent and the role that it was started with`;
		attempt('prompt', () => host.promptIfReady(id, CHECK_PROMPT), (why) => why ?? 'taken');
		attempt('notify', () => host.resultWaits(undefined, id, 'kalfa checks this host'), () => 'told');
		attempt('close', () => host.closeWhenIdle(id), () => 'it ends after its turn');
	}
	return { host: name, lines, passes: lines.every(({ problem }) => problem === undefined) };
}
