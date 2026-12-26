// Brings the unfinished code that another machine sent to a checkout here: the
// one that is on its branch, or a new worktree. `kalfa sync pickup` and `kalfa
// agents continue` choose the code and the checkout, and look whether a session
// works there; this does the rest, in steps that can each be done twice, so the
// same command finishes a run that was stopped. What stands in the way is a
// CodeStop, and nothing has changed then. Whoever calls it holds the lock of the
// pickup.
import { execFileSync } from 'node:child_process';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Adapter } from '../../src/adapters/adapter.ts';
import { buildNote } from '../../src/cli/task-worktree.ts';
import { KalfaError } from '../../src/core/errors.ts';
import { isShared } from '../../src/core/memory/homes.ts';
import { type GitRun, prepareWorktree } from '../../src/core/worktree.ts';
import { type AppliedCode, applyCodeBundle, checkBranch, goesOnFrom, missingBase, takeObjects } from './apply-bundle.ts';
import { branchHere, type Source } from './both-went-on.ts';
import { checkoutDir, noteCheckout, noteTurn } from './checkout-store.ts';
import { type CodeBundle, gitBundlePath, hasCode, isSameCode } from './code-bundle.ts';
import { CodeStop } from './code-stop.ts';
import { gitIn } from './git-run.ts';
import { commitOf, commitsBeyond, homeGit } from './home-git.ts';
import { type Deadline, gitUntil } from './limited-git.ts';
import { CODE, CODE_FILE, type CodeAbout, type Machines, MACHINES, readMachine } from './machines.ts';
import { named } from './move-worktree.ts';
import { makeWorktree, PLAIN } from './new-worktree.ts';
import { RemoteHome } from './remote-home.ts';
import { syncTarget } from './settings.ts';
import { knownHostsPath, pickupDir } from './sync-folder.ts';

/** A bundle of another machine. */
export interface Offer {
	machine: string;
	checkout: string;
	bundle: CodeBundle;
	about?: CodeAbout;
}

/** The bundles that the other machines sent, of the Shared projects. */
export const offersOf = (env: NodeJS.ProcessEnv, { others }: Machines): Offer[] =>
	others.flatMap(({ name, code = [] }) => code.flatMap(({ checkout, bundle, about }) => (bundle && isShared(env, bundle.project) ? [{ machine: name, checkout, bundle, ...(about && { about }) }] : [])));

/** The offers of `among` that no machine went on from: the newest of each line of work. */
export const newestOf = (among: readonly Offer[]): Offer[] => among.filter(({ machine, bundle }) => !among.some((other) => other.bundle.from?.machine === machine && isSameCode(other.bundle.from, bundle)));

export interface BringOptions {
	env: NodeJS.ProcessEnv;
	/** The Shared home. */
	home: string;
	/** The main checkout of the repository here. */
	main: string;
	/** The checkout that is on the branch already, which takes the code; a new worktree when there is none. */
	path?: string;
	/** The harnesses, whose files a new worktree gets. */
	adapters: ReadonlyMap<string, Adapter>;
	now: Date;
	/** When the two remotes have to have answered. */
	deadline?: Deadline;
	/** Asks origin for what is new there also when nothing is missing here. */
	asksOrigin?: boolean;
	/** The last look before something changes, when the code is on this machine. */
	beforeChange?: () => void;
}

export interface Brought {
	bundle: CodeBundle;
	/** The checkout that has it. */
	path: string;
	/** What was done to have a new worktree. */
	made?: string;
	applied: AppliedCode;
	/** How many commits origin has on the branch that the code does not have, as of the last fetch. */
	ahead: number;
	/** What came of the build of a new worktree. */
	built?: string;
}

/** Takes the code of an offer into the folder `dir`. The machine can have sent something newer since it was listed, and that is what comes. */
async function takeCode({ machine, checkout, bundle }: Offer, dir: string, { env, home, deadline }: BringOptions): Promise<CodeBundle> {
	if (!hasCode(bundle)) return bundle;
	const repository = join(dir, 'taken.git');
	gitIn(dir).run(['init', '--quiet', '--bare', '--template=', repository]);
	const changed = () => new CodeStop('moved', `${machine} changed what it has of ${bundle.branch} at this moment; run the command again`);
	const remote = new RemoteHome(repository, syncTarget(env)!, knownHostsPath(home), deadline);
	const isThere = await remote.fetchCode(machine, checkout).catch((error: unknown) => {
		throw error instanceof KalfaError ? new CodeStop('offline', error.message) : error;
	});
	if (!isThere) throw changed();
	const git = homeGit(repository);
	const now = readMachine(git, machine, commitOf(git, `${MACHINES}${machine}`)!, '').code?.find((code) => code.checkout === checkout)?.bundle;
	if (!now || !hasCode(now) || now.branch !== bundle.branch || now.project !== bundle.project) throw changed();
	writeFileSync(gitBundlePath(dir), git.bytes(['cat-file', 'blob', `${CODE}${machine}/${checkout}:${CODE_FILE}`]));
	return now;
}

/** Asks origin for what is new in the repository at `main`; why not, when it did not come. */
export async function askOrigin(main: string, deadline: Deadline = Infinity): Promise<string | undefined> {
	const { code, err, late } = await gitUntil(main, ['fetch', '--quiet', 'origin'], {}, deadline);
	return code === 0 ? undefined : `git fetch origin failed in ${main}: ${late ? 'origin did not answer in time' : err.trim()}`;
}

/** Brings the commits that the bundle stands on, when they are not here. `asked`: origin is asked already, and this is its answer. */
async function fetchBase({ machine }: Offer, bundle: CodeBundle, { main, deadline }: BringOptions, asked: Promise<string | undefined> | undefined): Promise<void> {
	if (!asked && !missingBase(main, bundle).length) return;
	const fault = await (asked ?? askOrigin(main, deadline));
	const missing = missingBase(main, bundle).map((commit) => commit.slice(0, 10));
	if (!missing.length) return;
	const stands = `the code stands on commits that are not here (${named(missing)}), and`;
	throw fault ? new CodeStop('offline', `${stands} ${fault}`) : new CodeStop('gone', `${stands} origin has them no more; push ${bundle.branch} on ${machine}`);
}

/** git for a new worktree. What origin has was looked at already, so it asks it nothing. */
const worktreeGit: GitRun = (cwd, args) => {
	if (args[0] === 'fetch') return '';
	try {
		return execFileSync('git', args, { cwd, env: { ...process.env, ...PLAIN }, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
	} catch (error) {
		throw new KalfaError(`git ${args[0]} failed in ${cwd}: ${((error as { stderr?: string }).stderr || (error as Error).message).trim()}`);
	}
};

/**
 * A new worktree for the bundle in `dir`: on the branch when that is here or on
 * origin, else on a new one at the commit that the code stands on. So it is too
 * where origin's branch has commits that the code does not: whoever works in the
 * worktree joins the two.
 */
function newWorktree(dir: string, bundle: CodeBundle, source: Source, { home, main }: BringOptions): { path: string; made: string } {
	const { branch, base, head } = bundle;
	takeObjects(main, dir, bundle);
	const git = gitIn(main);
	const own = branchHere(main, branch);
	if (own) checkBranch(own, bundle, source);
	const start = base[0] ?? head;
	const onOrigin = own ? undefined : commitOf(git, `refs/remotes/origin/${branch}`);
	if (onOrigin && !goesOnFrom(main, onOrigin, bundle)) git.run(['branch', '--no-track', branch, start]);
	const { path, note } = makeWorktree(home, main, branch, () => prepareWorktree(main, branch, worktreeGit, own || onOrigin ? undefined : start));
	return { path, made: note };
}

/** The worktree of a branch whose code is all here or on origin, or nowhere yet, as the start of a worker makes it. */
export function plainWorktree(main: string, branch: string, { env, home, adapters }: Pick<BringOptions, 'env' | 'home' | 'adapters'>): { path: string; made: string; built?: string } {
	const { path, note } = makeWorktree(home, main, branch, () => prepareWorktree(main, branch, worktreeGit));
	return { path, made: note, built: buildNote(path, { adapters, env }) };
}

/** The commits of the branch that origin has beyond the branch here. */
export function commitsAhead(main: string, branch: string): number {
	const git = gitIn(main);
	const onOrigin = commitOf(git, `refs/remotes/origin/${branch}`);
	return onOrigin ? commitsBeyond(git, onOrigin, `refs/heads/${branch}`) : 0;
}

export async function bringCode(offer: Offer, options: BringOptions): Promise<Brought> {
	const { env, home, main, now, adapters } = options;
	const { machine, checkout, bundle: { branch } } = offer;
	if (options.path && !commitOf(gitIn(main), `refs/heads/${branch}`)) throw new CodeStop('here', `${branch} has no commit yet in ${options.path}; push it on ${machine}, and pull it here first`);
	const dir = pickupDir(home);
	rmSync(dir, { recursive: true, force: true });
	mkdirSync(dir, { recursive: true });
	try {
		// Beside the question for the code, since each of the two takes its time on the network.
		const asked = options.asksOrigin ? askOrigin(main, options.deadline) : undefined;
		const bundle = await takeCode(offer, dir, options);
		await fetchBase(offer, bundle, options, asked);
		options.beforeChange?.();
		const source = { machine, checkout };
		const { path, made } = options.path ? { path: options.path, made: undefined } : newWorktree(dir, bundle, source, options);
		const applied = applyCodeBundle(path, dir, bundle, source, now);
		const { project, task, head, edits } = bundle;
		const has = { head, ...(edits && { edits }) };
		// The next look at the checkout finds the same; until then no line offers again what is here. What is more here than what came only that look can tell.
		if (applied.isJoined) noteTurn(home, path);
		else noteCheckout(checkoutDir(home, path), { path, project, branch, ...(task && { task }), code: 'picked', picked: { ...source, ...has }, has });
		// After the code, since its rules and skills can be others than the ones of the commit that the worktree began at.
		const built = made ? buildNote(path, { adapters, env }) : undefined;
		return { bundle, path, applied, ahead: commitsAhead(main, branch), ...(made && { made }), ...(built && { built }) };
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
}
