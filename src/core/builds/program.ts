import { spawnSync } from 'node:child_process';
import { KalfaError } from '../errors.ts';
import { msLeft } from '../git-limit.ts';

/** What the trial of a build runs besides Node. */
export const TRIAL_PROGRAMS = ['git', 'jq', 'bash'] as const;

export class Overran extends KalfaError {}

export interface Ran {
	ok: boolean;
	stdout: string;
	stderr: string;
	/** The line that says why it failed. */
	why: string;
}

export interface RunOptions {
	cwd: string;
	env: NodeJS.ProcessEnv;
	limitMs: number;
	input?: string;
	/** In a process group of its own, which ends with it: for a program that may hang or leave others behind. */
	alone?: boolean;
}

const MOST_OUTPUT = 64 * 1024 * 1024;
const NAMES_A_FAULT = /^(?:FAIL|fatal|error|npm error (?!code)|kalfa\b.*:)|\w*Error: /;

function endGroup(pid: number): void {
	try {
		process.kill(-pid, 'SIGKILL');
	} catch (error) {
		if (!['ESRCH', 'EPERM'].includes((error as NodeJS.ErrnoException).code ?? '')) throw error;
	}
}

function whyOf(stdout: string, stderr: string, status: number | null): string {
	const lines = `${stderr}\n${stdout}`.split('\n').map((line) => line.trim()).filter(Boolean);
	return lines.find((line) => NAMES_A_FAULT.test(line)) ?? lines[0] ?? `it ended with ${status}`;
}

export function run(program: string, args: readonly string[], { cwd, env, limitMs, input = '', alone = false }: RunOptions): Ran {
	const timeout = Math.min(limitMs, msLeft());
	const options = { cwd, env, input, timeout, encoding: 'utf8', killSignal: 'SIGKILL', maxBuffer: MOST_OUTPUT, detached: alone } as const;
	const out = spawnSync(program, args, options);
	if (alone && out.pid) endGroup(out.pid);
	const { code, message } = (out.error ?? {}) as NodeJS.ErrnoException;
	if (code === 'ETIMEDOUT') throw new Overran(`it did not end in ${Math.ceil(timeout / 1000)} s`);
	const endedBeforeItsInput = code === 'EPIPE' && out.status !== null;
	if (code !== undefined && !endedBeforeItsInput) return { ok: false, stdout: '', stderr: '', why: `${program} did not run: ${message}` };
	return { ok: out.status === 0, stdout: out.stdout, stderr: out.stderr, why: whyOf(out.stdout, out.stderr, out.status) };
}
