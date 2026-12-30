// What the tests of a sync that is slow or cut off share: a run of kalfa as a
// program, and a git in front of the real one that is slow or that ends kalfa.
import assert from 'node:assert/strict';
import { type ChildProcess, execFileSync, spawn } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { delimiter, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { tempDir } from '../../test/helpers.ts';
import type { SyncStateJson } from './json.ts';
import { type Machine, recordText, twoMachines } from './sync-fixtures.ts';

export const BIN = fileURLToPath(new URL('../../src/cli/bin.ts', import.meta.url));
export const GIT = execFileSync('sh', ['-c', 'command -v git'], { encoding: 'utf8' }).trim();
export const NO_SETTINGS = { GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' };

// The session host of the machine that runs the tests is not asked.
export const bin = tempDir();
writeFileSync(join(bin, 'booster'), "#!/bin/sh\ncase \"$*\" in *project*) echo '{\"projects\":[]}' ;; *) echo '[]' ;; esac\n", { mode: 0o755 });

export const until = async (what: string, holds: () => boolean, ms = 15_000): Promise<void> => {
	for (const end = Date.now() + ms; !holds(); await new Promise((resolve) => setTimeout(resolve, 20))) assert.ok(Date.now() < end, `it did not come: ${what}`);
};

/** A git in front of the real one, which writes its process down and then does `first`, a part of a shell script. */
export function gitInFront(first: string): { env: Record<string, string>; pids: () => number[] } {
	const dir = tempDir();
	writeFileSync(join(dir, 'git'), `#!/bin/sh\necho $$ >> "${dir}/pids"\n${first}\nexec "${GIT}" "$@"\n`, { mode: 0o755 });
	return { env: { PATH: [dir, bin, process.env.PATH].join(delimiter) }, pids: () => (existsSync(join(dir, 'pids')) ? readFileSync(join(dir, 'pids'), 'utf8').split('\n').filter(Boolean).map(Number) : []) };
}

export interface Ran {
	code: number | null;
	signal: NodeJS.Signals | null;
	ms: number;
	document: SyncStateJson;
}

/** `kalfa sync run --json` as a program, in a process group of its own as booster starts it. */
export function start({ home, env }: Machine, args: string[] = [], more: Record<string, string> = {}): { child: ChildProcess; ended: Promise<Ran> } {
	const at = Date.now();
	const child = spawn(process.execPath, [BIN, 'sync', 'run', '--json', ...args], { cwd: home, env: { ...env, PATH: [bin, env.PATH].join(delimiter), ...NO_SETTINGS, ...more }, stdio: ['ignore', 'pipe', 'inherit'], detached: true });
	let out = '';
	child.stdout!.on('data', (data) => (out += data));
	const ended = new Promise<Ran>((resolve) => child.once('close', (code, signal) => resolve({ code, signal, ms: Date.now() - at, document: out ? JSON.parse(out) : undefined })));
	return { child, ended };
}

export const run = (machine: Machine, args?: string[], more?: Record<string, string>): Promise<Ran> => start(machine, args, more).ended;

/** Two machines that both wrote something, so that a sync of `two` makes a merge, moves files and pushes. */
export async function bothWrote() {
	const world = await twoMachines();
	const { one, two } = world;
	one.write({ [one.path('one')]: recordText('From one') });
	await one.synced();
	two.write({ [two.path('two')]: recordText('From two') });
	return world;
}
