// The lock files of the git in a Memory home, and in the small repository that
// the sync has beside it. git makes one before it changes the index or a ref and
// takes it away after; one that was killed leaves it, and every later git there
// fails until it goes. A lock file does not say whose it is, and its age proves
// nothing: git holds one for as long as an editor is open. So one goes only when
// no living git is at work in the home.
import { spawnSync } from 'node:child_process';
import { lstatSync, readdirSync, readFileSync, readlinkSync, rmSync } from 'node:fs';
import { basename, join, resolve, sep } from 'node:path';
import { KalfaError } from '../errors.ts';
import { GitCutOff, msLeft, workUntil } from '../git-limit.ts';
import { realPath } from '../same-path.ts';
import { sleepSync } from '../sleep.ts';
import { HomeBusy } from './home-lock.ts';

/** How long a write waits for a git that kalfa's lock does not cover; with the lock's own wait it stays under a hook's 10 s. */
const WAIT_MS = 2_000;
/** A younger lock is not judged: another program than git can have it for a moment. */
const SETTLED_MS = 1_000;
/** How often the processes of the machine are looked at while a lock stays, and how long one look may take. */
const LOOK_EVERY_MS = 250;
const LOOK_MS = 5_000;
const LOCALE_THAT_KEEPS_LETTERS = process.platform === 'darwin' ? 'en_US.UTF-8' : 'C.UTF-8';

interface LockFile {
	path: string;
	/** Tells it from another one that came to its place. */
	mark: string;
	at: number;
}

function namesIn(dir: string, recursive: boolean): string[] {
	try {
		return readdirSync(dir, { recursive, encoding: 'utf8' });
	} catch (error) {
		// git takes a folder of refs away with the last ref in it.
		if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
		throw error;
	}
}

function lockAt(path: string): LockFile[] {
	const file = lstatSync(path, { throwIfNoEntry: false });
	return file?.isFile() ? [{ path, mark: `${file.ino} ${file.mtimeMs} ${file.ctimeMs}`, at: file.mtimeMs }] : [];
}

/** The lock files in git's folder `dir` that a commit meets, or with `all` every one that a git of the sync can meet. No ref has a name that ends so. */
function locksIn(dir: string, all: boolean): LockFile[] {
	const refs = all ? 'refs' : join('refs', 'heads');
	const names = [...(all ? namesIn(dir, false) : ['index.lock', 'HEAD.lock']), ...namesIn(join(dir, refs), true).map((name) => join(refs, name))];
	return names.filter((name) => name.endsWith('.lock')).flatMap((name) => lockAt(join(dir, name)));
}

/** The output of a program that looks at processes; none when it is not there. Some of them end with 1 when one process of many is gone. */
function ask(program: string, args: readonly string[]): string | undefined {
	const timeout = Math.min(LOOK_MS, msLeft());
	const { error, stdout } = spawnSync(program, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout, maxBuffer: 64 * 1024 * 1024, env: { ...process.env, LC_ALL: LOCALE_THAT_KEEPS_LETTERS } });
	if ((error as NodeJS.ErrnoException | undefined)?.code === 'ETIMEDOUT') throw new GitCutOff(`the look at the processes of this machine (${basename(program)}) did not end in time: this machine is slow now`);
	return error ? undefined : stdout;
}

/** The living processes of git by their numbers, those of every user; none when they cannot be seen. */
function gits(): number[] | undefined {
	const listed = ask('ps', ['-axww', '-o', 'pid=,stat=,comm=']);
	if (!listed) return undefined;
	return listed.split('\n').flatMap((line) => {
		const [, pid, state, program] = /^\s*(\d+)\s+(\S+)\s+(.+?)\s*$/.exec(line) ?? [];
		return program && !state!.startsWith('Z') && basename(program).startsWith('git') ? [Number(pid)] : [];
	});
}

/** The folder that each of these processes is in; without the ones that cannot be asked. */
function foldersOf(pids: readonly number[]): Map<number, string> {
	if (process.platform === 'linux') {
		return new Map(
			pids.flatMap((pid) => {
				try {
					return [[pid, readlinkSync(`/proc/${pid}/cwd`)] as const];
				} catch {
					return [];
				}
			}),
		);
	}
	// By its place: the PATH that an app gives has no sbin.
	const said = ask('/usr/sbin/lsof', ['-a', '-d', 'cwd', '-p', pids.join(','), '-Fpn']) ?? '';
	return new Map([...said.matchAll(/^p(\d+)\n(?:f.*\n)?n(.*)$/gm)].map(([, pid, folder]) => [Number(pid), folder!]));
}

function isAlive(pid: number): boolean {
	try {
		process.kill(pid, 0);
		return true;
	} catch (error) {
		return (error as NodeJS.ErrnoException).code !== 'ESRCH';
	}
}

function gitDirsInEnvironments(pids: readonly number[]): string[] {
	if (process.platform === 'linux') {
		return pids.flatMap((pid) => {
			try {
				return /(?:^|\0)GIT_DIR=([^\0]+)/.exec(readFileSync(`/proc/${pid}/environ`, 'utf8'))?.[1] ?? [];
			} catch {
				return [];
			}
		});
	}
	const lines = ask('ps', ['-Eww', '-o', 'args=', '-p', pids.join(',')]) ?? '';
	return [...lines.matchAll(/\sGIT_DIR=(.+?)(?=\s[^\s=]+=|$)/gm)].map(([, path]) => path!);
}

/** Whether the command line of one of these processes, which are in `folders`, or `GIT_DIR` in its environment names a place that is `inHome`. */
function areSentThere(pids: readonly number[], folders: readonly string[], home: string, inHome: (path: string) => boolean): boolean {
	const lines = ask('ps', ['-ww', '-o', 'args=', '-p', pids.join(',')]);
	if (lines === undefined || lines.includes(home) || lines.includes(realPath(home))) return true;
	const named = [...lines.matchAll(/--git-dir[= ](\S+)/g)].map(([, path]) => path!);
	return [...named, ...gitDirsInEnvironments(pids)].some((path) => folders.some((folder) => inHome(realPath(resolve(folder, path)))));
}

/**
 * Whether a living git can be at work in the home, or in the folder of the sync
 * beside it; `undefined` when the processes cannot be seen. A git that changes
 * files is in the folder that it works in, and another one is there too or has
 * the place in its command line or its environment. One whose folder cannot be
 * seen counts as at work there. The home alone is asked for, since a machine can
 * have many gits that live for days in other folders.
 */
export function gitWorksIn(home: string): boolean | undefined {
	const living = gits();
	if (!living?.length) return living && false;
	const folders = foldersOf(living);
	const places = [realPath(home), `${realPath(home)}.sync`];
	const inHome = (path: string) => places.some((place) => path === place || path.startsWith(place + sep));
	if (living.some((pid) => (folders.has(pid) ? inHome(folders.get(pid)!) : isAlive(pid)))) return true;
	return folders.size > 0 && areSentThere([...folders.keys()], [...new Set(folders.values())], home, inHome);
}

/** Waits until `isFree` says so, for at most `waitMs`; `held` is what stands in the way. */
function waitUntilFree(waitMs: number, held: string, isFree: () => boolean): void {
	const isFreeInTime = () => {
		try {
			return isFree();
		} catch (error) {
			if (error instanceof GitCutOff) return false;
			throw error;
		}
	};
	for (const end = Math.min(Date.now() + waitMs, workUntil()); !isFreeInTime(); sleepSync(20)) {
		if (Date.now() >= end) throw new HomeBusy(`Memory home: another git command works in it (${held}), so this change was not written`);
	}
}

/** Whether a git works in the home, asked again only when the last answer is old. */
function watchGits(home: string, held: string): () => boolean {
	let last: { at: number; works: boolean } | undefined;
	return () => {
		if (last && Date.now() - last.at < LOOK_EVERY_MS) return last.works;
		// From its start, since a git that begins during a look is not in it: a lock that has settled is older than the look that judges it.
		const at = Date.now();
		const works = gitWorksIn(home);
		if (works === undefined) throw new KalfaError(`Memory home: a git left something there (${held}), and kalfa cannot see whether it still runs: when no git does, remove that by hand`);
		last = { works, at };
		return works;
	};
}

export interface Freeing {
	/** Every lock that a git of the sync can meet, and not only those of a commit. */
	all?: boolean;
	waitMs?: number;
	/** The folder of git's files, where it is not that of the home: a repository in the folder of the sync, whose gits the look at the processes sees too. */
	gitDir?: string;
}

/**
 * Waits until no lock of git is in the home, and takes away those that a dead
 * git left. The caller holds the home's lock, or the one that every writer of
 * `gitDir` holds, so no two processes do this at once and none takes away a lock
 * that came after the other one's. Throws HomeBusy when a living git keeps one.
 */
export function freeLocks(home: string, { all = false, waitMs = WAIT_MS, gitDir = join(home, '.git') }: Freeing = {}): void {
	const locks = () => locksIn(gitDir, all);
	const [first] = locks();
	if (!first) return;
	const works = watchGits(home, first.path);
	waitUntilFree(waitMs, first.path, () => {
		// The files are read before the processes: whoever made one of them is seen then, or is dead.
		const held = locks();
		if (held.some(({ at }) => Math.abs(Date.now() - at) < SETTLED_MS)) return false;
		// The look takes seconds on a slow machine, and the other git can have ended meanwhile.
		if (held.length && works()) return !locks().length;
		for (const { path, mark } of held) if (lockAt(path)[0]?.mark === mark) rmSync(path, { force: true });
		return !locks().length;
	});
}

/** Waits until no git can be at work in the home: before `left`, which a dead sync left beside it, goes. */
export const untilNoGitWorks = (home: string, left: string, waitMs: number): void => {
	const works = watchGits(home, left);
	waitUntilFree(waitMs, left, () => !works());
};

/** git's words for a lock file that is there. */
const MET_LOCK = /Unable to create '.*\.lock': File exists/;

/** Whether git failed since another one, dead or alive, had a lock. */
export const metLock = (stderr: string | null | undefined): boolean => MET_LOCK.test(stderr ?? '');
