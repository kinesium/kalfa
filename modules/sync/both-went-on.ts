// A branch that went on on two machines (ADR 0004): each has work on it that the
// other one does not have. kalfa joins no code by itself, since a merge can need
// a person. It keeps what the other machine has under a ref here (kept-code.ts)
// and gives the command that merges it. A branch that has all of that code is
// joined, however it came to that, and then it goes on from it as from code that
// a pickup brought (look.ts).
import { existsSync } from 'node:fs';
import { checkoutsOf } from '../../src/core/git.ts';
import { taskIdOf } from '../../src/core/task-record.ts';
import { worktreePath } from '../../src/core/worktree.ts';
import { type Code, type CodeBundle, isSameCode, tipOf } from './code-bundle.ts';
import { CodeStop } from './code-stop.ts';
import { changedTracked, type Git, gitIn } from './git-run.ts';
import { commitOf, commitsBeyond, contains } from './home-git.ts';
import { KEPT_DAYS, keepThere, thereRef } from './kept-code.ts';
import { gitDirOf, named, stoppedWork } from './move-worktree.ts';
import { type Picked, pickedOn } from './pickup-note.ts';

/** Where a bundle comes from: the machine, and the checkout by the name it has there. */
export type Source = Pick<Picked, 'machine' | 'checkout'>;

/** The branch here that the code is of. */
export interface BranchHere {
	/** The main checkout. */
	main: string;
	/** The checkout that is on the branch; none where no one is. */
	path?: string;
	/** Its last commit. */
	tip: string;
}

export const isOf = (picked: Picked | undefined, { machine, checkout }: Source): picked is Picked => picked?.machine === machine && picked.checkout === checkout;

/** Whether the commit `tip` has all of the code, its edits too. */
export const hasAll = (git: Git, tip: string, code: Code): boolean => contains(git, tip, tipOf(code));

/**
 * Whether the branch at `tip` has all of the code already, so nothing has to
 * come. Not while it is where the last pickup put it and the other machine has
 * something else since: that one took commits back then, and the branch follows.
 */
export const isJoined = (git: Git, tip: string, code: Code, source: Source, picked: Picked | undefined): boolean =>
	!(isOf(picked, source) && picked.head === tip && !isSameCode(picked, code)) && hasAll(git, tip, code);

/** The branch in the repository at `main`; none when it is not there. */
export function branchHere(main: string, branch: string): BranchHere | undefined {
	const tip = commitOf(gitIn(main), `refs/heads/${branch}`);
	const path = checkoutsOf(main).find((checkout) => checkout.branch === branch && existsSync(checkout.path))?.path;
	return tip ? { main, tip, ...(path && { path }) } : undefined;
}

const pickedAt = ({ path }: BranchHere, branch: string): Picked | undefined => (path ? pickedOn(gitDirOf(gitIn(path)), branch) : undefined);

/** Whether the repository at `main` has all of the code on its branch. */
export function isJoinedIn(main: string, bundle: CodeBundle, source: Source): boolean {
	const here = branchHere(main, bundle.branch);
	return !!here && isJoined(gitIn(main), here.tip, bundle, source, pickedAt(here, bundle.branch));
}

const count = (n: number, word: string): string => `${n} ${word}${n === 1 ? '' : 's'}`;

/** A word of a command for a shell. Without quotes, in which a shell would not read the `~` that a reader can put in the place of the home. */
const shellWord = (word: string): string => word.replace(/[^\w@%+=:,./-]/g, '\\$&');

/** The command that joins the two, for a person or an agent to run as it stands. The edits here are committed first: git merges into no file that has some, and its stash takes no new file that pickup left as an edit. */
function joinCommand({ main, path }: BranchHere, { branch }: CodeBundle, machine: string, hasEdits: boolean): string {
	const at = path ?? worktreePath(main, taskIdOf(branch));
	const steps = [
		...(path ? [] : [['-C', main, 'worktree', 'add', at, branch]]),
		...(hasEdits ? [['-C', at, 'commit', '-a', '-m', `Edits before the join with ${machine}`]] : []),
		['-C', at, 'merge', '--no-ff', '--no-edit', thereRef(branch, machine)],
	];
	return steps.map((step) => ['git', ...step].map(shellWord).join(' ')).join(' && ');
}

/** `2 commits and changes that are not committed (a.txt)`. */
const hereWords = (commits: number, changed: readonly string[]): string => [commits ? count(commits, 'commit') : '', changed.length ? `changes that are not committed (${named(changed)})` : ''].filter(Boolean).join(' and ');

/** What stands on the two sides, when the commits of both are here. */
function sides(git: Git, tip: string, { head, edits }: CodeBundle): { own: number; theirs: string } {
	const there = commitsBeyond(git, head, tip);
	return { own: commitsBeyond(git, tip, head), theirs: [there ? count(there, 'commit') : '', edits ? 'edits' : ''].filter(Boolean).join(' and ') };
}

/** Why the code of `machine`, which stands under its ref here, does not come to the branch: what each side has, and how the two are joined. */
function joinStop(git: Git, here: BranchHere, bundle: CodeBundle, machine: string, changed: readonly string[]): CodeStop {
	const { branch } = bundle;
	const { own, theirs } = sides(git, here.tip, bundle);
	const there = theirs ? `${machine} has ${theirs} that ${theirs === '1 commit' ? 'is' : 'are'} not here` : `${machine} took commits back`;
	const join = `What ${machine} has is kept in this repository under ${thereRef(branch, machine)}, for ${KEPT_DAYS} days or until it is joined.`;
	const command = joinCommand(here, bundle, machine, changed.length > 0);
	if (own) return new CodeStop('both', `both machines went on with ${branch}: here it has ${hereWords(own, changed)}, which ${machine} does not have, and ${there}.\n${join} This joins the two:\n${command}`);
	return new CodeStop('here', `${here.path} has changes of its own that are not committed: ${named(changed)}; and ${there}.\n${join} Put your changes away and do the same step again, or join the two with this:\n${command}`);
}

/** Refuses the bundle, whose objects are here, for a branch with work of its own; from then on the ref has what the other machine has. */
export function refuseBoth(git: Git, here: BranchHere, bundle: CodeBundle, { machine }: Source, changed: readonly string[]): never {
	keepThere(git, bundle.branch, machine, bundle);
	throw joinStop(git, here, bundle, machine, changed);
}

/**
 * How many commits the branch at `tip` has that the bundle has not, as far as
 * this machine can tell. The commits of the bundle can be on the other machine
 * alone, so what is known of them is what they stand on: what origin had, and the
 * code that either machine last took from the other one. None when some of that
 * is not here, since a fetch can still show that nothing stands in the way.
 */
function commitsHere(git: Git, tip: string, { base, from, head }: CodeBundle, source: Source, picked: Picked | undefined): number | undefined {
	const isHere = (commit: string) => commitOf(git, commit) !== undefined;
	const beyond = (known: readonly string[]) => Number(git.run(['rev-list', '--count', tip, '--not', ...known, '--']));
	const stands = [...base, ...(from ? [from.head] : [])];
	const isWhole = isHere(head);
	if (!stands.every(isHere) || (!stands.length && !isWhole)) return undefined;
	const taken = isOf(picked, source) && isHere(picked.head) ? [picked.head] : [];
	const own = beyond([...stands, ...taken, ...(isWhole ? [head] : [])]);
	return own && isWhole ? beyond([head]) : own;
}

/**
 * Why a bundle could not come to the branch here, for a list that asks no
 * remote; none where that is not known. In the same words as the refusal once
 * the ref has the code; before that it names `step`, the command that brings it.
 */
export function bothWentOn(main: string, bundle: CodeBundle, source: Source, step: string): CodeStop | undefined {
	const { branch } = bundle;
	const here = branchHere(main, branch);
	if (!here) return undefined;
	const git = gitIn(here.path ?? main);
	const own = commitsHere(git, here.tip, bundle, source, pickedAt(here, branch));
	if (!own) return undefined;
	const stopped = here.path && stoppedWork(here.path);
	if (stopped) return stopped;
	const changed = here.path ? changedTracked(git) : [];
	if (commitOf(git, thereRef(branch, source.machine)) === tipOf(bundle)) return joinStop(git, here, bundle, source.machine, changed);
	return new CodeStop('both', `both machines went on with ${branch}: here it has ${hereWords(own, changed)}, which ${source.machine} does not have. This keeps what ${source.machine} has beside it, changes nothing else, and says how to join the two:\n${step}`);
}
