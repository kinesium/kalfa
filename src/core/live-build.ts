// The guard of `npm run build` (scripts/build.ts), for a checkout that a machine
// runs kalfa from (`kalfa setup link`): each harness's kalfa hook, or `kalfa` on
// PATH, is in its dist/. A build there makes what is checked out live for every
// session at once. On the branch of the releases that is how such a machine gets
// an update; on any other branch it is a mistake, so the guard refuses it and
// names the way: build the branch in a scratch worktree, whose dist/ nothing
// runs. KALFA_ALLOW_LIVE_BUILD=1 builds anyway, on purpose. A machine that runs a
// release or a dev build has it in the folder of versions (builds/folder.ts), so
// there the guard finds nothing live in a checkout and lets every branch build.
import { existsSync } from 'node:fs';
import { delimiter, isAbsolute, join, relative, sep } from 'node:path';
import type { Adapter } from '../adapters/adapter.ts';
import { KalfaError } from './errors.ts';
import { branchesOf, currentBranch, defaultBranch } from './git.ts';
import { readSettings } from './install.ts';
import { realPath } from './same-path.ts';

export const ALLOW_LIVE_BUILD = 'KALFA_ALLOW_LIVE_BUILD';
const RELEASES = 'main';

/** One way the machine runs a file of a dist/ folder: what runs it, and the file. */
export interface LiveUse {
	by: string;
	file: string;
}

/** What `npm run build` does: build, refuse with a reason, or build after a warning. */
export type BuildVerdict = { build: true; warning?: string } | { build: false; reason: string };

/** The files of `dist` that the machine runs: each harness's kalfa hook, and `kalfa` on PATH. */
export function liveUses(dist: string, env: NodeJS.ProcessEnv, adapters: Iterable<Adapter>): LiveUse[] {
	if (!existsSync(dist)) return [];
	const inside = within(realPath(dist));
	const uses: LiveUse[] = [];
	for (const adapter of adapters) {
		if (!adapter.user || !env.HOME) continue;
		for (const file of adapter.user.hookPrograms(settingsOrNothing(join(env.HOME, adapter.user.settings)))) {
			if (inside(file)) uses.push({ by: `the ${adapter.name} hooks`, file });
		}
	}
	const onPath = firstOnPath('kalfa', env);
	if (onPath && inside(onPath)) uses.push({ by: `kalfa on PATH (${onPath})`, file: realPath(onPath) });
	return uses;
}

/** The branch that goes live at `root`: the one of the releases where origin has it, also beside another default branch (docs/releases.md), else the default branch. */
const liveBranch = (root: string): string => (branchesOf(root).origin.has(RELEASES) ? RELEASES : defaultBranch(root));

/** Whether a build of `branch` into a dist/ folder with these live uses may go on, where `live` is the branch that goes live. */
export function buildVerdict(uses: readonly LiveUse[], branch: string | undefined, live: string, allowed: boolean): BuildVerdict {
	if (!uses.length || branch === live) return { build: true };
	const what = branch ? `the branch ${branch}` : 'a detached HEAD';
	if (allowed) return { build: true, warning: `kalfa build: ${ALLOW_LIVE_BUILD}=1: this build makes ${what} the kalfa of every session; build ${live} here again to go back.` };
	return {
		build: false,
		reason: [
			"kalfa build: refused. This folder's dist/ is the kalfa this machine runs:",
			...uses.map((use) => `  - ${use.by}: ${use.file}`),
			`The checkout is on ${what}, not ${live}: a build here makes it live for every session at once.`,
			`To update the kalfa of this machine, build ${live} here:`,
			`  git switch ${live} && git pull --ff-only && npm ci && npm run build`,
			'To build what is checked out, use a scratch worktree, whose dist/ nothing runs:',
			'  git worktree add --detach <dir> HEAD && ln -s "$PWD/node_modules" <dir>/node_modules && (cd <dir> && npm run build)',
			`To make it live on purpose, run the build again with ${ALLOW_LIVE_BUILD}=1.`,
		].join('\n'),
	};
}

/** The verdict for a build at `root`, into `root`/dist. */
export function guardBuild(root: string, env: NodeJS.ProcessEnv, adapters: Iterable<Adapter>): BuildVerdict {
	return buildVerdict(liveUses(join(root, 'dist'), env, adapters), currentBranch(root), liveBranch(root), env[ALLOW_LIVE_BUILD] === '1');
}

/** A test for "this path is in `dir`", after symbolic links; `dir` is a real path. */
function within(dir: string): (path: string) => boolean {
	return (path) => {
		const rel = relative(dir, realPath(path));
		return rel !== '' && rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel);
	};
}

/** A settings file that cannot be read runs no hooks, so it names no live use. */
function settingsOrNothing(path: string): Record<string, unknown> {
	try {
		return readSettings(path) ?? {};
	} catch (error) {
		if (error instanceof KalfaError) return {};
		throw error;
	}
}

/** The first `name` on PATH, as a shell would find it. */
function firstOnPath(name: string, env: NodeJS.ProcessEnv): string | undefined {
	for (const dir of (env.PATH ?? '').split(delimiter)) {
		const candidate = dir ? join(dir, name) : '';
		if (candidate && existsSync(candidate)) return candidate;
	}
	return undefined;
}
