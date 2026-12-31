// Puts a Code bundle on a worktree: its commits are commits of the branch
// again, and its edits are edits that are not committed. It changes a worktree
// only when nothing there can get lost, and says why when it does not. A
// worktree without changes of its own whose branch the bundle goes on from just
// moves on. One that still has the code that the other machine went on from, or
// that came from that checkout itself, moves on too, and what it had stays under
// a ref of kalfa's own: that is the way back of work that went to another
// machine, however often it goes there and back. A worktree with work of its own
// that the bundle does not have is left alone (both-went-on.ts).
import { resolve } from 'node:path';
import { KalfaError } from '../../src/core/errors.ts';
import { currentBranch } from '../../src/core/git.ts';
import { projectKey } from '../../src/core/memory/home.ts';
import { mainCheckout } from '../../src/core/private-dir.ts';
import { type BranchHere, hasAll, isJoined, isOf, refuseBoth, type Source } from './both-went-on.ts';
import { type Code, type CodeBundle, EDITS_REF, gitBundlePath, hasCode, HEAD_REF, isSameCode } from './code-bundle.ts';
import { codeNow } from './code-state.ts';
import { CodeStop } from './code-stop.ts';
import { changedTracked, fromBundle, type Git, gitIn, linesOf } from './git-run.ts';
import { contains } from './home-git.ts';
import { keep } from './kept-code.ts';
import { finishMove, gitDirOf, headOf, moveWorktree, named, stoppedWork } from './move-worktree.ts';
import { isAsPicked, notePicked, type Picked, pickedOn } from './pickup-note.ts';

/** The commits the bundle stands on that the repository at `root` does not have; a fetch of origin brings them. */
export function missingBase(root: string, bundle: CodeBundle): string[] {
	const git = gitIn(root);
	return bundle.base.filter((commit) => !git.ok(['cat-file', '-e', `${commit}^{commit}`]));
}

export interface AppliedCode {
	/** How many commits the branch got; 0 when it had them all. */
	commits: number;
	/** Whether there are edits now that are not committed. */
	edits: boolean;
	/** The ref that has the code that was here, when it was not all in the bundle's own commits. */
	kept?: string;
	/** The branch had all of the bundle, and more, so nothing was done. */
	isJoined?: true;
}

function checkWorktree(worktree: string, git: Git, bundle: CodeBundle): void {
	const project = projectKey(mainCheckout(worktree));
	if (project !== bundle.project) throw new KalfaError(`the code is of ${bundle.project}, and ${worktree} is a checkout of ${project}`);
	const branch = currentBranch(worktree);
	if (branch !== bundle.branch) throw new KalfaError(`the code is of the branch ${bundle.branch}, and ${worktree} is on ${branch ?? 'no branch'}`);
	const stopped = stoppedWork(worktree);
	if (stopped) throw stopped;
	if (git.run(['config', '--type=bool', '--default=false', '--get', 'core.sparseCheckout']).trim() === 'true') throw new CodeStop('here', `${worktree} is a sparse checkout, and code of another machine needs every file of the repository; git sparse-checkout disable brings them`);
	const missing = missingBase(worktree, bundle);
	if (missing.length) throw new KalfaError(`the code stands on commits that are not here (${named(missing.map((commit) => commit.slice(0, 10)))}); run git fetch origin, then try again`);
}

/** Brings the objects of the bundle in `dir` into the repository at `root`, with no ref: the branch will name them, or the ref of a refusal. */
export function takeObjects(root: string, dir: string, bundle: CodeBundle): void {
	if (!hasCode(bundle)) return;
	const git = gitIn(root);
	const refs = { ...(bundle.commits ? { [HEAD_REF]: bundle.head } : {}), ...(bundle.edits ? { [EDITS_REF]: bundle.edits } : {}) };
	const file = resolve(gitBundlePath(dir));
	const heads = Object.fromEntries(linesOf(git.run(['bundle', 'list-heads', file])).map((line) => line.split(' ').reverse()));
	if (Object.entries(refs).some(([ref, commit]) => heads[ref] !== commit)) throw new KalfaError(`${file} does not hold the commits that its bundle.yaml names; run the same command again`);
	fromBundle(git).run(['fetch', '--quiet', '--no-tags', '--no-write-fetch-head', '--no-recurse-submodules', file, ...Object.keys(refs)]);
}

/** Whether the bundle holds all that a branch at `tip` has, or went on from just that. */
export const goesOnFrom = (root: string, tip: string, bundle: CodeBundle): boolean => gitIn(root).ok(['merge-base', '--is-ancestor', tip, bundle.head]) || (!!bundle.from && isSameCode({ head: tip }, bundle.from));

/** Refuses a bundle for a branch that is checked out nowhere, when a worktree of it could not take the bundle, so none is made for nothing. */
export function checkBranch(here: BranchHere, bundle: CodeBundle, source: Source): void {
	const git = gitIn(here.main);
	if (!goesOnFrom(here.main, here.tip, bundle) && !isJoined(git, here.tip, bundle, source, undefined)) refuseBoth(git, here, bundle, source, []);
}

/** What the worktree has now, when the bundle can take its place, and whether it has to be kept; `joined` when it has all of the bundle already. Else it is refused. */
function codeBefore(worktree: string, git: Git, bundle: CodeBundle, source: Source): { code: Code; isKept: boolean } | 'joined' {
	const head = headOf(git);
	const changed = changedTracked(git);
	if (!changed.length && contains(git, bundle.head, head)) return { code: { head }, isKept: false };
	const picked = pickedOn(gitDirOf(git), bundle.branch);
	const code = codeNow(worktree);
	if (code) {
		const state = { head: code.head, ...(code.edits && { edits: code.edits }) };
		// The other machine joined the edits that were made here too, so its own commits have them.
		if (isSameCode(state, bundle) || (state.edits && hasAll(git, bundle.head, state))) return { code: state, isKept: false };
		if ((isAsPicked(state, picked) && isOf(picked, source)) || (bundle.from && isSameCode(state, bundle.from))) return { code: state, isKept: true };
	}
	if (isJoined(git, head, bundle, source, picked)) return 'joined';
	return refuseBoth(git, { main: mainCheckout(worktree), path: worktree, tip: head }, bundle, source, changed);
}

/**
 * Puts the Code bundle in `dir` on `worktree`, a checkout of its repository on
 * its branch. The branch may be behind the bundle, as a new one is that starts
 * at a commit of `bundle.base`. A move that was stopped half way here is
 * finished first.
 */
export function applyCodeBundle(worktree: string, dir: string, bundle: CodeBundle, source: Source, now = new Date()): AppliedCode {
	const git = gitIn(worktree);
	checkWorktree(worktree, git, bundle);
	takeObjects(worktree, dir, bundle);
	finishMove(worktree);
	const before = codeBefore(worktree, git, bundle, source);
	if (before === 'joined') return { commits: 0, edits: changedTracked(git).length > 0, isJoined: true };
	const { code, isKept } = before;
	const { branch, head, edits } = bundle;
	const to: Picked = { ...source, head, ...(edits && { edits }) };
	if (isSameCode(code, bundle)) {
		notePicked(gitDirOf(git), branch, to);
		return { commits: 0, edits: edits !== undefined };
	}
	const commits = Number(git.run(['rev-list', '--count', `${code.head}..${head}`]));
	let kept: string | undefined;
	moveWorktree(worktree, { branch, old: code, to }, () => {
		if (isKept) kept = keep(worktree, git, branch, code, now);
	});
	return { commits, edits: edits !== undefined, ...(kept && { kept }) };
}
