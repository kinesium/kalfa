// git over the network, under a limit. git starts ssh, and ssh would go on when
// only git is stopped, so both run in a process group of their own, which the
// limit ends as a whole: first with a word, so that git takes its lock files
// and half packs away, then for good. No signal to kalfa's own group reaches
// that group, so whoever ends kalfa ends it through the handler here.
import { spawn } from 'node:child_process';
import { gitArgs, gitEnv } from './git-run.ts';

/** How long git has to clean up, inside the limit. */
const GRACE_MS = 300;

export interface RemoteRun {
	/** The exit code; none when a signal ended it. */
	code: number | null;
	out: string;
	err: string;
	/** Whether the limit ended it. */
	late: boolean;
}

/** When a sync has to be done, in milliseconds since the epoch; `Infinity` for one that nobody waits for. */
export type Deadline = number;

export const timeLeft = (deadline: Deadline): number => deadline - Date.now();

/** Whether a git over the network can begin at all. */
export const hasTimeFor = (deadline: Deadline): boolean => timeLeft(deadline) > GRACE_MS;

/** The groups that run now, each by the number of its git. */
const groups = new Set<number>();
/** The signal that ends kalfa, once one came. */
let ending: NodeJS.Signals | undefined;

function signalGroup(group: number, signal: NodeJS.Signals): void {
	try {
		process.kill(-group, signal);
	} catch {
		// It has ended in the meantime.
	}
}

const SIGNALS = ['SIGTERM', 'SIGINT'] as const;

/** Ends kalfa as the signal does by itself. */
function endKalfa(signal: NodeJS.Signals): void {
	for (const each of SIGNALS) process.off(each, endGroups);
	process.kill(process.pid, signal);
}

/** Ends every group, and kalfa after the last one, or a moment after the word that nothing outlives. */
function endGroups(signal: NodeJS.Signals): void {
	if (ending) return;
	ending = signal;
	for (const group of groups) signalGroup(group, 'SIGTERM');
	setTimeout(() => {
		for (const group of groups) signalGroup(group, 'SIGKILL');
		setTimeout(() => endKalfa(signal), GRACE_MS);
	}, GRACE_MS);
}

/** kalfa listens for a signal only while a group runs, so at any other time it ends at once. */
function follow(group: number): void {
	if (!groups.size) for (const signal of SIGNALS) process.on(signal, endGroups);
	groups.add(group);
}

/** False when kalfa ends, so that nothing goes on with the answer of a git that was ended with it. */
function unfollow(group: number): boolean {
	groups.delete(group);
	if (ending) {
		if (!groups.size) endKalfa(ending);
		return false;
	}
	if (!groups.size) for (const signal of SIGNALS) process.off(signal, endGroups);
	return true;
}

/** Runs git in `cwd` until `deadline`. */
export function gitUntil(cwd: string, args: readonly string[], env: Record<string, string>, deadline: Deadline): Promise<RemoteRun> {
	if (!hasTimeFor(deadline)) return Promise.resolve({ code: null, out: '', err: '', late: true });
	const left = timeLeft(deadline);
	return new Promise((resolve, reject) => {
		const child = spawn('git', gitArgs(args), { cwd, env: gitEnv(env), stdio: ['ignore', 'pipe', 'pipe'], detached: true });
		child.on('error', reject);
		const { pid } = child;
		if (pid === undefined) return;
		follow(pid);
		const [out, err]: [Buffer[], Buffer[]] = [[], []];
		let late = false;
		const end = (signal: NodeJS.Signals) => {
			late = true;
			signalGroup(pid, signal);
		};
		const timers = Number.isFinite(left) ? [setTimeout(() => end('SIGTERM'), left - GRACE_MS), setTimeout(() => end('SIGKILL'), left)] : [];
		child.stdout.on('data', (part: Buffer) => out.push(part));
		child.stderr.on('data', (part: Buffer) => err.push(part));
		child.on('close', (code) => {
			for (const timer of timers) clearTimeout(timer);
			if (unfollow(pid)) resolve({ code, out: Buffer.concat(out).toString('utf8'), err: Buffer.concat(err).toString('utf8'), late });
		});
	});
}
