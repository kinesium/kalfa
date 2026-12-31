// The guard of a main session (ADR 0005, amended 2026-12-31). Such a session is
// always free for the user, so where it gives its work away (core/delegation.ts) a
// tool call that does work on a repository is refused before it runs: a change of a
// file in a checkout, and the commands of shell-work.ts. A subagent has the
// environment of its session, so it is refused the same. What a main session keeps
// stays free: kalfa's own commands, a Memory home, the private folder of a checkout,
// the temporary folders, the harness's own folder, and all that only reads.
//
// The guard is against a mistake and no wall. A shell command that writes a file
// itself (`sed -i`, a redirect), `git pull` without --ff-only, any other command of
// git and gh, and what src/core/shell/line.ts cannot see get through; a clone in a temporary
// folder is free, its push too. So a fault in here is a notice, and the action goes on.
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, join, sep } from 'node:path';
import type { HostOf } from '../../src/core/agent-host.ts';
import { delegatesWork } from '../../src/core/delegation.ts';
import type { EventOf, HandlerResult } from '../../src/core/events.ts';
import { allHomes } from '../../src/core/memory/homes.ts';
import type { HandlerContext } from '../../src/core/modules.ts';
import { isInGit, mainCheckout, PRIVATE_DIR } from '../../src/core/private-dir.ts';
import { repoRootOf } from '../../src/core/project.ts';
import { realPath } from '../../src/core/same-path.ts';
import { ROLE_ENV } from '../../src/core/session-env.ts';
import { shellWork } from './shell-work.ts';

/** The folders for what nobody keeps, where a harness has the scratch folder of its sessions too. */
export const temporaryFolders = ({ TMPDIR }: NodeJS.ProcessEnv): readonly string[] => [...(TMPDIR ? [TMPDIR] : []), '/tmp', '/var/tmp'];

type FoldersOf = typeof temporaryFolders;

/** The path as the disk has it; what is not there yet goes by its nearest folder that is. */
function onDisk(path: string): string {
	if (existsSync(path) || dirname(path) === path) return realPath(path);
	return join(onDisk(dirname(path)), basename(path));
}

const isIn = (path: string, dirs: readonly string[]): boolean => dirs.map(realPath).some((dir) => path === dir || path.startsWith(dir.endsWith(sep) ? dir : dir + sep));

/** The checkout of a repository around `path`; none outside every repository. */
function checkoutOf(path: string): string | undefined {
	const root = repoRootOf(path);
	return root !== undefined && isInGit(root) ? root : undefined;
}

/** Whether a change of the file is work on a repository. */
function isWorkOnFile(path: string, { env, ownFolders = [] }: HandlerContext, temporary: readonly string[]): boolean {
	const file = onDisk(path);
	const root = checkoutOf(file);
	return root !== undefined && !isIn(file, [...allHomes(env), ...temporary, ...ownFolders, join(root, PRIVATE_DIR)]);
}

/** Whether git works on a repository in `dir`. A worktree in a temporary folder writes to the repository that it is of. */
function isWorkInFolder(dir: string, { env }: HandlerContext, temporary: readonly string[]): boolean {
	const root = checkoutOf(onDisk(dir));
	return root !== undefined && !isIn(mainCheckout(root), [...allHomes(env), ...temporary]);
}

const refusal = (what: string): string =>
	`kalfa agents refused: this is a main session, which stays free for the user, so neither it nor its subagents do work on a repository (${what}). Give the work to a worker, in the user's words: kalfa agents worker --branch <type>/<name> "<goal>" --done-when "<what is true at the end, and its proof>"; the worker skill says how. A repository of another Agent is a request to that Agent: kalfa agents request new --to <agent>. Do not do it another way here.`;

/** Runs `find` where this session gives its work away, and refuses what it finds. */
function refuse(find: () => string | undefined, context: HandlerContext, hostOf: HostOf): HandlerResult | undefined {
	if (context.env[ROLE_ENV] !== 'main') return undefined;
	try {
		const what = delegatesWork(context, hostOf) ? find() : undefined;
		return what === undefined ? undefined : { block: refusal(what) };
	} catch (error) {
		return { notice: `kalfa agents: the guard of a main session did not run, so nothing was refused: ${(error as Error).message}` };
	}
}

export const guardFile =
	(hostOf: HostOf, foldersOf: FoldersOf = temporaryFolders) =>
	({ path, tool }: EventOf<'file.before'>, context: HandlerContext): HandlerResult | undefined =>
		refuse(() => (isWorkOnFile(path, context, foldersOf(context.env)) ? `${tool} of ${path}` : undefined), context, hostOf);

export const guardCommand =
	(hostOf: HostOf, foldersOf: FoldersOf = temporaryFolders) =>
	({ command, cwd }: EventOf<'command.before'>, context: HandlerContext): HandlerResult | undefined =>
		refuse(() => shellWork(command, cwd, context.env.HOME || homedir()).find(({ name, dir }) => name.startsWith('gh ') || dir === undefined || isWorkInFolder(dir, context, foldersOf(context.env)))?.name, context, hostOf);
