// The code that kalfa keeps in a repository under refs of its own, so no clean-up
// of git takes it: what a pickup took off a branch, and what another machine has
// of a branch that went on here too, until a merge joins the two
// (both-went-on.ts). Each goes after KEPT_DAYS.
import { copyFileSync, existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { type Code, tipOf } from './code-bundle.ts';
import { type Git, gitIn, linesOf } from './git-run.ts';
import { contains } from './home-git.ts';

/** Where the code that a pickup took off a branch is kept, by the branch and the time. */
export const KEPT = 'refs/kalfa/kept/';
/** Where the code of another machine is kept that a branch here could not take, by the branch and the machine. */
export const THERE = 'refs/kalfa/there/';
/** How long either is kept. */
export const KEPT_DAYS = 30;

/**
 * Keeps a state of the worktree under a ref, in the form of a git stash: a
 * commit of the files on the branch's last commit, with one more of the index.
 * So `git stash apply <ref>` puts the edits back, and the ref holds the commits.
 */
export function keep(worktree: string, git: Git, branch: string, { head, edits }: Code, now: Date): string {
	const work = mkdtempSync(join(tmpdir(), 'kalfa-keep-'));
	try {
		const index = git.run(['rev-parse', '--path-format=absolute', '--git-path', 'index']).trim();
		const copy = join(work, 'index');
		if (existsSync(index)) copyFileSync(index, copy);
		const commitOf = (tree: string, message: string, parents: string[]) => git.run(['commit-tree', tree, ...parents.flatMap((parent) => ['-p', parent]), '-m', message]).trim();
		const staged = commitOf(git.with({ GIT_INDEX_FILE: copy }).run(['write-tree']).trim(), `The index of ${branch}`, [head]);
		const kept = commitOf(`${edits ?? head}^{tree}`, `The code of ${branch} before kalfa sync pickup`, [head, staged]);
		const ref = `${KEPT}${branch}/${now.toISOString().replace(/[-:.]/g, '')}`;
		git.run(['update-ref', ref, kept, '']);
		return ref;
	} finally {
		rmSync(work, { recursive: true, force: true });
	}
}

export const thereRef = (branch: string, machine: string): string => `${THERE}${branch}/${machine}`;

/**
 * Keeps what `machine` has of the branch, whose objects are here already: its
 * commits, and its edits as one commit more. The name stays the same when newer
 * code takes the place of this one, so a command that names it goes on to work.
 * The commits have times of their own, so git's log of the ref says since when it
 * is kept; it writes nothing there for the commit that the ref has already.
 */
export function keepThere(git: Git, branch: string, machine: string, code: Code): string {
	const ref = thereRef(branch, machine);
	git.run(['update-ref', '-d', ref]);
	git.run(['update-ref', '--create-reflog', '-m', `kalfa: what ${machine} has of ${branch}`, ref, tipOf(code)]);
	return ref;
}

/** Since when, in seconds; none when git's log was cleared, and then it stays until it is joined. */
function keptSince(git: Git, ref: string): number | undefined {
	const [, at] = /@\{(\d+)\}$/.exec(linesOf(git.run(['reflog', 'show', '--date=unix', '--format=%gd', '--max-count=1', ref, '--']))[0] ?? '') ?? [];
	return at === undefined ? undefined : Number(at);
}

const refsBelow = (git: Git, prefix: string): string[][] => linesOf(git.run(['for-each-ref', '--format=%(committerdate:unix) %(objectname) %(refname)', prefix])).map((line) => line.split(' '));

/** Lets go of what was kept for long enough, and of what a branch has joined, in the repository of the checkout. */
export function dropOldKept(root: string, now = new Date()): void {
	const git = gitIn(root);
	const oldest = now.getTime() / 1000 - KEPT_DAYS * 24 * 3600;
	const drop = (ref: string) => git.run(['update-ref', '-d', ref]);
	for (const [at, , ref] of refsBelow(git, KEPT)) if (Number(at) < oldest) drop(ref!);
	for (const [, commit, ref] of refsBelow(git, THERE)) {
		const branch = ref!.slice(THERE.length, ref!.lastIndexOf('/'));
		if (contains(git, `refs/heads/${branch}`, commit!) || (keptSince(git, ref!) ?? Infinity) < oldest) drop(ref!);
	}
}
