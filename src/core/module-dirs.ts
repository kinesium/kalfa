// Where Modules are, in order: the package's own folder (or KALFA_MODULES_DIR),
// then the machine setting `module-dirs`. A Module that is not generic lives in
// its own folder or repository, which the user adds here. One in a repository is
// a checkout at the pinned commit in kalfa's data folder, so nothing changes in
// it before the user adds a newer commit.
import { existsSync, rmSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { KalfaError } from './errors.ts';
import { checkoutsOf, fetchAt } from './git-source.ts';
import { machineDataDir } from './machine-paths.ts';
import { modulesRoot } from './package-root.ts';
import { type GitModuleDir, loadSettings, type ModuleDir } from './settings.ts';

export type ModuleDirs = (env: NodeJS.ProcessEnv) => string[];

/** A path of the settings as it is on the disk. */
const expandHome = (dir: string, env: NodeJS.ProcessEnv) => (dir.startsWith('~/') ? join(env.HOME || homedir(), dir.slice(2)) : dir);

/** What a repository's folder is called: the last word of its address. A repository that is one Module has the Module's name. */
const repositoryName = (address: string): string => address.replace(/[/:]+$/, '').split(/[/:]/).at(-1)!.replace(/\.git$/, '');

/** The checkout of a repository at its commit. */
const checkoutOf = ({ git, commit }: GitModuleDir, env: NodeJS.ProcessEnv): string => join(checkoutsOf(machineDataDir(env), git), commit, repositoryName(git));

/** Where the Modules of an entry of `module-dirs` are on this machine. */
export const placeOf = (dir: ModuleDir, env: NodeJS.ProcessEnv): string => (typeof dir === 'string' ? expandHome(dir, env) : join(checkoutOf(dir, env), dir.path ?? ''));

/** Fetches the repository of an entry, when this machine does not have that commit yet. */
export function fetchModules(dir: GitModuleDir, env: NodeJS.ProcessEnv): void {
	const checkout = checkoutOf(dir, env);
	if (!existsSync(checkout)) fetchAt(checkout, dir.git, dir.commit);
}

/** Removes what this machine has of a repository, but for the commit `keep`. */
export function forgetModules({ git, commit }: GitModuleDir, env: NodeJS.ProcessEnv, keep?: string): void {
	if (commit !== keep) rmSync(join(checkoutsOf(machineDataDir(env), git), commit), { recursive: true, force: true });
}

/** The Module folders; bad machine settings are an error. */
export const moduleDirs: ModuleDirs = (env) => [...new Set([modulesRoot(env), ...(loadSettings(env)['module-dirs'] ?? []).map((dir) => placeOf(dir, env))])];

/** Where the Module folder at `index` of `moduleDirs` comes from: the first is the package's own (or KALFA_MODULES_DIR), the rest are the machine setting. */
export function moduleDirOrigin(index: number, env: NodeJS.ProcessEnv): string {
	if (index > 0) return 'added on this machine';
	return env.KALFA_MODULES_DIR ? 'KALFA_MODULES_DIR' : 'the package';
}

/**
 * The Module folders for the hook path: bad machine settings give only the
 * package's own folder, because the dispatcher reports the settings itself
 * and a hook must not break on them.
 */
export function moduleDirsOrOwn(env: NodeJS.ProcessEnv): string[] {
	try {
		return moduleDirs(env);
	} catch (error) {
		if (error instanceof KalfaError) return [modulesRoot(env)];
		throw error;
	}
}
