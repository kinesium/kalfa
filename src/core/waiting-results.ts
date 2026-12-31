// A result that waits (ADR 0005, amended 2026-12-30): what ended while the user
// did not look, kept for a session the user talks to until their next prompt
// there brings it (modules/agents/results.ts): the closed Task of a worker or an
// orchestrator, the end of a request thread, or what came back on a request of a
// conversation. Each result is a file of its own, so two that are left at the
// same moment both stay: `<cache>/results/<agent>.<host session>.<time>-<id>.json`,
// with `.<time>-<host session>.claim` after it once a prompt has claimed it.
// Until 2026-12-30 the session host typed a prompt for each result, which named
// it by its id, and such a prompt can still wait in the host's queue. The file is
// what makes the result come once: a prompt that names a result with no file
// comes too late, since a prompt before it brought that result.
// The host's id of a session (host-session.ts) is the key, since the one who
// leaves the result knows no other and /clear does not change it. The shim
// reads only the file names: it starts Node for a prompt when a file names this
// session, or the Agent of this main session, which gets the results of its
// Agent's sessions that have ended. A result is removed only after it was given.
// Like the lines of work it is machine state in the cache: the Task Record or
// the thread holds the work itself.
import { randomUUID } from 'node:crypto';
import { mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';
import { AGENT_NAME } from './agents.ts';
import { type HostSession, hostSessionOf, hostSessionSchema, hostTag } from './host-session.ts';
import { machineCacheDir } from './machine-paths.ts';

const RESULTS_DIR = 'results';
/** A result no prompt has brought for this many days is removed. */
const RESULT_DAYS = 30;
export const RESULT_MS = RESULT_DAYS * 86_400_000;
/** The file name part of a result that names no session. */
const NO_SESSION = 'none';
export const CLAIM_MS = 30_000;
const CLAIMED = /^(.+\.json)\.(\d+)-([\w-]+)\.claim$/;

// Not strict: a result left by a kalfa with one more field still arrives.
const resultSchema = z.object({
	/** The Agent of the session, or `conversation`; an Agent's main session gets the result when that session does not live. */
	agent: z.string().regex(AGENT_NAME),
	/** What a prompt that an older kalfa queued names it by. */
	id: z.string().optional(),
	/** The session it waits for; none when the work was started outside a session host, or for a request thread that is done. */
	session: hostSessionSchema.optional(),
	/** What the session reads: what ended, how, and the command that shows it. */
	text: z.string().min(1),
	/** When it was left, in ms. */
	at: z.number(),
});

export type Result = z.infer<typeof resultSchema>;

export interface WaitingResult extends Result {
	path: string;
	claim?: { by: string; at: number };
}

export const resultsDir = (env: NodeJS.ProcessEnv): string => join(machineCacheDir(env), RESULTS_DIR);

function prune(dir: string, now: number): void {
	for (const name of readdirSync(dir)) {
		const at = statSync(join(dir, name), { throwIfNoEntry: false })?.mtimeMs;
		if (at !== undefined && now - at > RESULT_MS) rmSync(join(dir, name), { force: true });
	}
}

/** Leaves a result for its session and returns its id; written whole under a hidden name first, so no reader sees half a file. */
export function leaveResult(env: NodeJS.ProcessEnv, { agent, session, text }: Omit<Result, 'at' | 'id'>, now = Date.now()): string {
	const dir = resultsDir(env);
	mkdirSync(dir, { recursive: true });
	const id = randomUUID().slice(0, 8);
	const hidden = join(dir, `.${id}`);
	writeFileSync(hidden, `${JSON.stringify(resultSchema.parse({ id, agent, session, text, at: now }))}\n`);
	renameSync(hidden, join(dir, `${agent}.${session ? hostTag(session) : NO_SESSION}.${now}-${id}.json`));
	prune(dir, now);
	return id;
}

/** A broken result counts as none. */
function parseResult(path: string): WaitingResult[] {
	const [, , at, by] = CLAIMED.exec(path) ?? [];
	try {
		return [{ ...resultSchema.parse(JSON.parse(readFileSync(path, 'utf8'))), path, ...(by && { claim: { by, at: Number(at) } }) }];
	} catch {
		return [];
	}
}

/** Every result that waits on this machine, the oldest first, also one that a prompt has claimed and not given yet. */
export function waitingResults(env: NodeJS.ProcessEnv): WaitingResult[] {
	const dir = resultsDir(env);
	let names: string[];
	try {
		names = readdirSync(dir).filter((name) => name.endsWith('.json') || CLAIMED.test(name));
	} catch {
		return [];
	}
	return names.flatMap((name) => parseResult(join(dir, name))).sort((a, b) => a.at - b.at || a.path.localeCompare(b.path));
}

const claimerOf = (env: NodeJS.ProcessEnv): string => {
	const session = hostSessionOf(env);
	return session ? hostTag(session) : NO_SESSION;
};

export const isFree = ({ claim }: WaitingResult, env: NodeJS.ProcessEnv, now = Date.now()): boolean => !claim || claim.by === claimerOf(env) || now - claim.at >= CLAIM_MS;

export function claimResult(result: WaitingResult, env: NodeJS.ProcessEnv, now = Date.now()): WaitingResult | undefined {
	const claim = { by: claimerOf(env), at: now };
	const path = `${CLAIMED.exec(result.path)?.[1] ?? result.path}.${claim.at}-${claim.by}.claim`;
	try {
		renameSync(result.path, path);
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
		throw error;
	}
	return { ...result, path, claim };
}

/** Removes the results that were given. */
export function removeResults(results: readonly WaitingResult[]): void {
	for (const { path } of results) rmSync(path, { force: true });
}

/** The start of a prompt that an older kalfa queued for a result, after `kalfa `; a POSIX extended regex too, since the shim matches it. */
export const NAMES_RESULT = '[a-z]+ result ([0-9a-f]{8}): ';

/** What the raw hook payload of such a prompt holds (`ModuleDefinition.filters`): a JSON text that starts with it. */
export const RESULT_PROMPT_FILTER = `"kalfa ${NAMES_RESULT}`;

const RESULT_PROMPT = new RegExp(`^kalfa ${NAMES_RESULT}([^,:]*)`);

/** The result that a queued prompt of an older kalfa brings, and what ended, up to the first comma or colon; none for any other prompt, also one that names no id. */
export function resultOfPrompt(prompt: string): { id: string; what: string } | undefined {
	const [, id, what] = RESULT_PROMPT.exec(prompt) ?? [];
	return id === undefined || what === undefined ? undefined : { id, what };
}
