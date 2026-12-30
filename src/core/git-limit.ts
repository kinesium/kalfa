// git in the time that a piece of work has as a whole, such as a run of the
// sync with a limit: a busy machine makes each of its forty short gits slow. The
// limit goes with the work, through every call and every await, so no function
// on the way has to know it. git ends on SIGTERM and takes its own lock files
// away first; SIGKILL would leave them, and they stop the next git.
import { AsyncLocalStorage } from 'node:async_hooks';
import { spawnSync, type SpawnSyncOptionsWithStringEncoding, type SpawnSyncReturns } from 'node:child_process';
import { KalfaError } from './errors.ts';

const limit = new AsyncLocalStorage<number>();

/** A git that did not come to its end. It says nothing of the repository, so it must never count as an answer, and the same command can go through a moment later. */
export class GitCutOff extends KalfaError {
	/** For the sync, which tells what passes by itself apart from what waits for a person (modules/sync/trouble.ts). */
	readonly trouble = { kind: 'moment' } as const;
}

/** When the work that calls this has to be done, in milliseconds since the epoch; `Infinity` without a limit. */
export const workUntil = (): number => limit.getStore() ?? Number.POSITIVE_INFINITY;

/** The milliseconds until then as a program takes them for its own limit: whole ones, and one at least. */
export const msLeft = (): number => Math.max(1, Math.ceil(workUntil() - Date.now()));

/** Runs `work`, whose gits end at `until`, or at the limit that is there already when that one comes first. */
export const withinLimit = <T>(until: number, work: () => T): T => limit.run(Math.min(until, workUntil()), work);

/** Runs `work` to its end: for steps that belong together, begun while there was time. */
export const withoutLimit = <T>(work: () => T): T => limit.run(Number.POSITIVE_INFINITY, work);

/** Refuses what needs `ms` when the work has less time than that left. */
export function needTime(ms: number, what: string): void {
	if (workUntil() - Date.now() < ms) throw new GitCutOff(`${what} did not begin, since the time that this run had was over: this machine is slow now`);
}

/** The signals with which someone ends a git. One that ends itself with another signal has a fault, which does not pass. */
const ENDED: ReadonlySet<string | null> = new Set(['SIGTERM', 'SIGINT', 'SIGHUP', 'SIGKILL']);

/** Runs `git <options> <args>`; throws GitCutOff when it did not come to its end. */
export function gitSync(args: readonly string[], spawn: Omit<SpawnSyncOptionsWithStringEncoding, 'timeout' | 'killSignal'>, options: readonly string[] = []): SpawnSyncReturns<string> {
	needTime(1, `git ${args[0]}`);
	const timeout = msLeft();
	const out = spawnSync('git', [...options, ...args], { ...spawn, ...(Number.isFinite(timeout) && { timeout, killSignal: 'SIGTERM' }) });
	const fault = (out.error as NodeJS.ErrnoException | undefined)?.code;
	if (fault === 'ETIMEDOUT' && out.status !== 0) throw new GitCutOff(`git ${args[0]} did not end in the time that this run had: this machine is slow now`);
	if (fault === undefined && ENDED.has(out.signal)) throw new GitCutOff(`git ${args[0]} was ended by ${out.signal}`);
	return out;
}
