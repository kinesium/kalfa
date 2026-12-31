// Runs the full checks of a release on one commit and writes the result
// `release/checks` for it (docs/releases.md).
//
//   npm run release:checks -- <full commit id>
//   npm run release:checks -- <full commit id> --urgent "<reason>"     with no run, by a maintainer, who answers in their own terminal
//
// The commit comes from GitHub into an empty folder, and its own check:macos runs
// there, so neither this checkout nor its version of the checks has a part in the
// result. It is good when all of them passed and the CI of the commit is green
// and left no test group out.
// Exit 0: good is written, 1: bad is written, 2: nothing is written.
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { command, fullCommit, type GitHub, gh, linuxCi, REPOSITORY, writeResult } from './release-github.ts';
import { ownTerminal, type Terminal, writeUrgentResult } from './release-urgent.ts';

const USAGE = 'usage: npm run release:checks -- <full commit id> [--urgent "<reason>"]';

function linuxCiOfRelease(github: GitHub, commit: string): Exclude<ReturnType<typeof linuxCi>, 'none' | 'incomplete'> {
	const ci = linuxCi(github, commit);
	if (ci === 'none') throw new Error(`the CI has not run on ${commit}`);
	if (ci === 'incomplete') throw new Error(`the Linux CI left tests out on ${commit}, so nobody knows whether they pass`);
	return ci;
}

/** Runs the commit's own checks in a copy that holds nothing else; whether all of them passed. */
function checksPass(commit: string, source: string): boolean {
	const copy = mkdtempSync(join(tmpdir(), 'kalfa-release-'));
	const git = (...args: string[]) => execFileSync('git', ['-C', copy, ...args], { encoding: 'utf8', stdio: 'pipe' }).trim();
	try {
		git('init', '--quiet');
		git('fetch', '--quiet', '--depth=1', source, commit);
		git('checkout', '--quiet', '--detach', commit);
		const { status, signal, error } = spawnSync(process.execPath, ['scripts/macos-checks.ts'], { cwd: copy, stdio: 'inherit' });
		if (error) throw error;
		if (status !== 0 && status !== 1) throw new Error(`the checks did not run to their end (${signal ?? status})`);
		if (git('rev-parse', 'HEAD') !== commit || git('status', '--porcelain') !== '') throw new Error('the copy changed during the checks');
		return status === 0;
	} finally {
		rmSync(copy, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
	}
}

type SecondsAsleep = () => number;

function secondsAsleepSinceBoot(): number {
	const [CLOCK_MONOTONIC_RAW, CLOCK_UPTIME_RAW] = [4, 8];
	const difference = `printf "%.3f", clock_gettime(${CLOCK_MONOTONIC_RAW}) - clock_gettime(${CLOCK_UPTIME_RAW})`;
	return Number(execFileSync('/usr/bin/perl', ['-MTime::HiRes=clock_gettime', '-e', difference], { encoding: 'utf8' }));
}

function keepMacAwake(): SecondsAsleep {
	if (process.platform !== 'darwin') throw new Error('the checks run on a Mac');
	const before = secondsAsleepSinceBoot();
	const caffeinate = spawn('/usr/bin/caffeinate', ['-i', '-s', '-w', String(process.pid)], { stdio: 'ignore' });
	caffeinate.once('error', (error) => console.error(`release:checks: the Mac is not kept awake: ${error.message}`));
	caffeinate.unref();
	return () => secondsAsleepSinceBoot() - before;
}

export interface Surroundings {
	github: GitHub;
	/** Where git fetches the commit from. */
	source: string;
	/** Milliseconds before the next look at a CI that still runs, and how many looks it gets. */
	pause: number;
	looks: number;
	keepAwake(): SecondsAsleep;
	terminal: Terminal;
}

export async function checks(args: readonly string[], { github, source, pause, looks, keepAwake, terminal }: Surroundings): Promise<number> {
	const [id, flag, reason, ...more] = args;
	if ((flag !== undefined && flag !== '--urgent') || more.length > 0) throw new Error(USAGE);
	const commit = fullCommit(id);
	if (flag) {
		await writeUrgentResult(github, terminal, commit, 'release/checks', reason);
		return 0;
	}
	const write = (good: boolean, sentence: string): number => {
		writeResult(github, commit, 'release/checks', good, sentence);
		return good ? 0 : 1;
	};

	const secondsAsleep = keepAwake();
	if (linuxCiOfRelease(github, commit) === 'red') return write(false, 'The Linux CI is not green');
	if (!checksPass(commit, source)) {
		const asleep = secondsAsleep();
		if (asleep >= 1) throw new Error(`a check failed, but the Mac slept for ${Math.ceil(asleep / 60)} min during the run, so that proves nothing. Run the checks again, with the lid open`);
		return write(false, 'A check on macOS failed');
	}
	let ci = linuxCiOfRelease(github, commit);
	for (let left = looks; ci === 'running' && left > 0; left--) {
		await sleep(pause);
		ci = linuxCiOfRelease(github, commit);
	}
	return ci === 'green' ? write(true, 'Every check passed on macOS and in the Linux CI') : write(false, 'The Linux CI is not green');
}

if (import.meta.main) await command('release:checks', () => checks(process.argv.slice(2), { github: gh, source: `https://github.com/${REPOSITORY}.git`, pause: 15_000, looks: 120, keepAwake: keepMacAwake, terminal: ownTerminal }));
