import { gitSync } from './git-limit.ts';

/** The checked-out branch at `root`; `undefined` on a detached HEAD or outside git. */
export function currentBranch(root: string): string | undefined {
	const out = gitSync(['symbolic-ref', '--quiet', '--short', 'HEAD'], { cwd: root, encoding: 'utf8' });
	return out.status === 0 ? out.stdout.trim() : undefined;
}

const git = (root: string, args: string[]) => gitSync(args, { cwd: root, encoding: 'utf8' });

/**
 * The default branch at `root`: the one origin's HEAD names, else `main` or
 * `master`, whichever is there (a clone made before origin/HEAD, or none), else
 * the one that git gives a repository without a commit.
 */
export function defaultBranch(root: string): string {
	const head = git(root, ['symbolic-ref', '--quiet', '--short', 'refs/remotes/origin/HEAD']);
	const ref = head.status === 0 ? head.stdout.trim() : '';
	if (ref.startsWith('origin/')) return ref.slice('origin/'.length);
	const has = (branch: string) => git(root, ['show-ref', '--verify', '--quiet', `refs/heads/${branch}`]).status === 0;
	if (has('main')) return 'main';
	if (has('master')) return 'master';
	// Before its first commit a repository has no branch, only the name of the one it starts with.
	const [first, configured] = [currentBranch(root), git(root, ['config', 'init.defaultBranch']).stdout.trim()];
	return first && [configured, 'master'].includes(first) ? first : 'main';
}

const RELEASES = 'main';

/** The branch of the releases at `root`, also beside another default branch (docs/releases.md); none where origin does not have it. */
export const releaseBranch = (root: string): string | undefined => (branchesOf(root).origin.has(RELEASES) ? RELEASES : undefined);

/** Whether `branch` stays for good at `root`, so it is never the branch of one Task. */
export const isLongLived = (root: string, branch: string): boolean => branch === defaultBranch(root) || branch === releaseBranch(root);

/** The commit checked out at `root`, and how many commits up to it no remote branch known here has: all of them without a remote. `undefined` before the first commit or outside git. */
export function headCommit(root: string): { commit: string; unpushed: number } | undefined {
	const head = git(root, ['rev-parse', '--verify', '--quiet', 'HEAD^{commit}']);
	if (head.status !== 0) return undefined;
	const commit = head.stdout.trim();
	const count = git(root, ['rev-list', '--count', commit, '--not', '--remotes']);
	return count.status === 0 ? { commit, unpushed: Number(count.stdout.trim()) } : undefined;
}

/** The commit of the branch `branch` here; none where there is no such branch. */
export function branchCommit(root: string, branch: string): string | undefined {
	const out = git(root, ['rev-parse', '--verify', '--quiet', `refs/heads/${branch}^{commit}`]);
	return out.status === 0 ? out.stdout.trim() : undefined;
}

/** Whether what is checked out at `root` has the commit `commit` in its history. */
export const holdsCommit = (root: string, commit: string): boolean => git(root, ['merge-base', '--is-ancestor', commit, 'HEAD']).status === 0;

/** Whether the repository at `root` has the commit `commit`. */
export const hasCommit = (root: string, commit: string): boolean => git(root, ['cat-file', '-e', `${commit}^{commit}`]).status === 0;

/** The commit time of HEAD; `undefined` outside git or before the first commit. */
export function headTime(root: string): Date | undefined {
	const out = git(root, ['log', '-1', '--format=%cI']);
	const time = out.status === 0 ? out.stdout.trim() : '';
	return time ? new Date(time) : undefined;
}

/**
 * The local day (YYYY-MM-DD) of each commit on every ref, by committer date:
 * a rebase or a merge is work on the day it was made. With `since` (a local
 * YYYY-MM-DD), the commits from that day's start on; none outside git.
 */
export function commitDays(root: string, since?: string): string[] {
	const out = git(root, ['log', '--all', '--format=%cd', '--date=format-local:%Y-%m-%d', ...(since ? [`--since=${since} 00:00`] : [])]);
	return out.status === 0 ? out.stdout.split('\n').filter(Boolean) : [];
}

/** The commits on HEAD after `since`, newest first, as `<short hash> <subject>`; at most `max`, and how many more there are. */
export function commitsSince(root: string, since: Date, max: number): { lines: string[]; more: number } {
	// `--after` keeps a commit of the same second; the strict test on %ct drops it.
	const out = git(root, ['log', `--after=${since.toISOString()}`, '--format=%ct %h %s']);
	const all = (out.status === 0 ? out.stdout.split('\n').filter(Boolean) : [])
		.filter((line) => Number(line.slice(0, line.indexOf(' '))) * 1000 > since.getTime())
		.map((line) => line.slice(line.indexOf(' ') + 1));
	return { lines: all.slice(0, max), more: Math.max(0, all.length - max) };
}

/** The day (YYYY-MM-DD) of the first commit of the page `path`, through its renames; `today` for one with no commit, and `undefined` where the history is not whole (a shallow clone) or there is no git. */
export function firstCommitDay(root: string, path: string, today: string): string | undefined {
	const shallow = git(root, ['rev-parse', '--is-shallow-repository']);
	if (shallow.status !== 0 || shallow.stdout.trim() !== 'false') return undefined;
	// --follow takes a similar older page for the source of a new one, so only a near copy counts as a rename.
	const out = git(root, ['log', '--follow', '-M90%', '--diff-filter=A', '--format=%as', '--', path]);
	return out.stdout.trim().split('\n').at(-1) || today;
}

/** The branches that the repository at `root` has, by where they are: here, and on origin as of the last fetch. */
export function branchesOf(root: string): { here: ReadonlySet<string>; origin: ReadonlySet<string> } {
	const names = (prefix: string): ReadonlySet<string> => new Set(git(root, ['for-each-ref', '--format=%(refname)', prefix]).stdout?.split('\n').filter(Boolean).map((ref) => ref.slice(prefix.length)));
	return { here: names('refs/heads/'), origin: names('refs/remotes/origin/') };
}

/** The checkouts of the repository at `root`, the main one first, each with its branch; none for one on no branch. */
export function checkoutsOf(root: string): { path: string; branch?: string }[] {
	const blocks = git(root, ['worktree', 'list', '--porcelain']).stdout?.split('\n\n') ?? [];
	const line = (block: string, word: string) => block.split('\n').find((l) => l.startsWith(`${word} `))?.slice(word.length + 1);
	return blocks.flatMap((block) => {
		const [path, branch] = [line(block, 'worktree'), line(block, 'branch')];
		return path ? [{ path, ...(branch && { branch: branch.replace(/^refs\/heads\//, '') }) }] : [];
	});
}

/** The same by branch; a checkout on no branch is left out. */
export const checkoutsByBranch = (root: string): Map<string, string> => new Map(checkoutsOf(root).flatMap(({ path, branch }) => (branch ? [[branch, path] as const] : [])));

/** How many commits of the branch `branch` no remote branch known here has. */
export const unpushedOn = (root: string, branch: string): number => Number(git(root, ['rev-list', '--count', `refs/heads/${branch}`, '--not', '--remotes']).stdout?.trim()) || 0;

/** How many files of the checkout at `root` are changed or new; the ignored ones do not count. */
export const changedFiles = (root: string): number => (git(root, ['status', '--porcelain']).stdout ?? '').split('\n').filter(Boolean).length;
