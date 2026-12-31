// A worktree that can be made by a command that is killed. git leaves a
// worktree that is not whole then: locked, half filled, and refused by the next
// try. A note stands while one is made, so the next run takes such a one away;
// one that the user made is never touched.
import { existsSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { z } from 'zod';
import { untilNoGitWorks } from '../../src/core/memory/git-locks.ts';
import { samePath } from '../../src/core/same-path.ts';
import { taskIdOf } from '../../src/core/task-record.ts';
import { type Worktree, worktreePath } from '../../src/core/worktree.ts';
import { gitIn } from './git-run.ts';
import { homeGit } from './home-git.ts';
import { makingPath, readJson, writeJson } from './sync-folder.ts';

const makingSchema = z.object({ main: z.string(), path: z.string() });

/** git as `make` has to run it: in plain words, since what it writes into a lock is in the language of the user. */
export const PLAIN = { LC_ALL: 'C' };

/** Whether git has the lock on a worktree itself, which it has until the worktree is whole; one of a person says something else. */
function isBeingMade(admin: string): boolean {
	const lock = join(admin, 'locked');
	return existsSync(lock) && readFileSync(lock, 'utf8').trim() === 'initializing';
}

/** The folder of a worktree can be gone while git still has its own for it. */
const isPlace = (a: string, b: string): boolean => basename(a) === basename(b) && samePath(dirname(a), dirname(b));

/** The folders that git has in `gitDir` for the worktree at `path` and has not finished. */
export function unfinishedIn(gitDir: string, path: string): string[] {
	const dir = join(gitDir, 'worktrees');
	if (!existsSync(dir)) return [];
	return readdirSync(dir)
		.map((name) => join(dir, name))
		.filter((admin) => {
			if (!isBeingMade(admin)) return false;
			const link = join(admin, 'gitdir');
			// The file that names the worktree comes after the lock.
			return existsSync(link) ? isPlace(dirname(readFileSync(link, 'utf8').trim()), path) : basename(admin).startsWith(basename(path));
		});
}

/** Takes the worktree `dir` of the home away, with what is in it, and with what git keeps of one that it did not finish. */
export function clearWorktree(home: string, dir: string): void {
	for (const left of [dir, ...unfinishedIn(join(home, '.git'), dir)]) rmSync(left, { recursive: true, force: true });
	homeGit(home).run(['worktree', 'prune']);
}

/** The same for what a dead run left, after at most `waitMs` for the end of a git of it that still runs. */
export function clearLeftWorktree(home: string, dir: string, waitMs: number): void {
	if (existsSync(dir) || unfinishedIn(join(home, '.git'), dir).length) untilNoGitWorks(home, dir, waitMs);
	clearWorktree(home, dir);
}

/** Takes away the worktree whose making a run before this one did not end. */
export function clearUnfinished(home: string): void {
	const making = readJson(makingPath(home), makingSchema);
	if (!making) return;
	const unfinished = existsSync(making.main) ? unfinishedIn(gitIn(making.main).run(['rev-parse', '--path-format=absolute', '--git-common-dir']).trim(), making.path) : [];
	if (unfinished.length) for (const dir of [making.path, ...unfinished]) rmSync(dir, { recursive: true, force: true });
	rmSync(makingPath(home), { force: true });
}

/** Runs `make`, which makes the worktree of the branch, or takes the one that is there. It runs git with PLAIN. */
export function makeWorktree(home: string, main: string, branch: string, make: () => Worktree): Worktree {
	const path = worktreePath(main, taskIdOf(branch));
	if (existsSync(path)) return make();
	writeJson(makingPath(home), { main, path });
	try {
		return make();
	} finally {
		// A git that fails takes away itself what it began.
		rmSync(makingPath(home), { force: true });
	}
}
