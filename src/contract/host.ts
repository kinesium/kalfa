// A session host through the contract (docs/contract.md): its program answers
// six verbs, each with one JSON document. booster came before it and is asked in
// its own way (agent-host.ts), so whoever works with a host sees one interface.
import { execFileSync } from 'node:child_process';
import { basename } from 'node:path';
import { z } from 'zod';
import type { AgentHost, HostAgentSession } from '../core/agent-host.ts';
import { ROLES } from '../core/agents.ts';
import { HostRefused, KalfaError } from '../core/errors.ts';
import { folderOfProject } from '../core/known-folders.ts';
import { AGENT_ENV, HARNESS_ENV, ROLE_ENV } from '../core/session-env.ts';
import { PROTOCOL } from './documents.ts';

export const HOST_VERBS = ['sessions', 'start', 'prompt', 'close', 'retire', 'notify'] as const;
export type HostVerb = (typeof HOST_VERBS)[number];

/** Runs the verb with a document; returns the text of the answer, also of one with an error. */
export type HostExec = (verb: HostVerb, document: object) => string;

/** How long a host may take for one answer, where the caller sets no limit of its own. */
const TIMEOUT_MS = 20_000;

export const hostExec =
	(program: string, limit?: number): HostExec =>
	(verb, document) => {
		try {
			return execFileSync(program, ['kalfa', verb], { encoding: 'utf8', input: JSON.stringify({ protocol: PROTOCOL, ...document }), stdio: ['pipe', 'pipe', 'pipe'], timeout: limit ?? TIMEOUT_MS, killSignal: limit === undefined ? 'SIGTERM' : 'SIGKILL' });
		} catch (error) {
			const { stdout, stderr, message } = error as { stdout?: string; stderr?: string; message: string };
			if (stdout?.trim()) return stdout;
			throw new KalfaError(`${basename(program)} ${verb}: ${(stderr?.trim() || message).split('\n', 1)[0]}`);
		}
	};

const session = z.looseObject({
	id: z.string().min(1),
	cwd: z.string().min(1),
	name: z.string().optional(),
	agent: z.string().optional(),
	role: z.string().optional(),
	kind: z.enum(['agent', 'shell']).default('agent'),
	state: z.enum(['idle', 'asking', 'working']).optional(),
	ended: z.boolean().optional(),
});

const ANSWERS = {
	sessions: z.looseObject({ sessions: z.array(session), sockets: z.array(z.string().min(1)).optional() }),
	start: z.looseObject({ id: z.string().min(1) }),
	prompt: z.looseObject({ taken: z.boolean(), why: z.string().optional() }),
	close: z.looseObject({}),
	retire: z.looseObject({}),
	notify: z.looseObject({}),
} as const;

/** Asks the host and checks its answer. */
export function askHost<Verb extends HostVerb>(name: string, exec: HostExec, verb: Verb, document: object = {}): z.infer<(typeof ANSWERS)[Verb]> {
	const text = exec(verb, document);
	let answer: unknown;
	try {
		answer = JSON.parse(text);
	} catch {
		throw new KalfaError(`${name} ${verb}: the answer is no JSON`);
	}
	const { error } = (answer ?? {}) as { error?: unknown };
	if (typeof error === 'string') throw new HostRefused(`${name} ${verb}: ${error}`);
	const result = ANSWERS[verb].safeParse(answer);
	if (!result.success) throw new KalfaError(`${name} ${verb}: ${result.error.issues.map((issue) => `${issue.path.join('.') || '(top)'}: ${issue.message}`).join('; ')}`);
	return result.data as z.infer<(typeof ANSWERS)[Verb]>;
}

const isRole = (role: string | undefined): role is NonNullable<HostAgentSession['role']> => ROLES.some((each) => each === role);

function sessionOf({ id, cwd, name, agent, role, kind, state, ended }: z.infer<typeof session>): HostAgentSession {
	return { id, dir: cwd, ...(name && { name }), ...(agent && { agent }), ...(isRole(role) && { role }), shell: kind === 'shell', ...(state && { doing: state }), ...(ended && { ended }) };
}

/** The host with the name `name` whose verbs `exec` runs. */
export function contractHost(name: string, exec: HostExec, env: NodeJS.ProcessEnv): AgentHost {
	const ask = <Verb extends HostVerb>(verb: Verb, document?: object) => askHost(name, exec, verb, document);
	const typed = (id: string, text: string, when: 'ready' | 'queued') => ask('prompt', { id, text, when });
	return {
		name,
		sessions: () => ask('sessions').sessions.map(sessionOf),
		folderOf: (key) => folderOfProject(env, key),
		start: (cwd, agent, role, prompt) => ask('start', { cwd, prompt, name: agent, ...(env[HARNESS_ENV] && { harness: env[HARNESS_ENV] }), env: { [AGENT_ENV]: agent, [ROLE_ENV]: role } }).id,
		startPlain: (cwd, prompt, program) => ask('start', { cwd, prompt, ...(program && { harness: program }), env: {} }).id,
		sockets: () => ask('sessions').sockets ?? [],
		prompt(id, text) {
			const { taken, why } = typed(id, text, 'queued');
			if (!taken) throw new KalfaError(why ?? `${name} did not take it`);
		},
		promptIfReady(id, text) {
			const { taken, why } = typed(id, text, 'ready');
			return taken ? undefined : (why ?? 'its agent is busy');
		},
		closeWhenIdle: (id) => void ask('close', { id }),
		closeFinished: (id, task, result) => void ask('close', { id, task, result }),
		retire(id, work) {
			try {
				ask('retire', { id, ...('task' in work ? { task: work.task, result: work.text } : work) });
				return true;
			} catch (error) {
				// A host that does not know the verb answers it with an error, as one that failed does.
				if (error instanceof KalfaError) return false;
				throw error;
			}
		},
		resultWaits: (agent, session, text) => void ask('notify', { text, ...(agent && { agent }), ...(session && { session }) }),
	};
}
