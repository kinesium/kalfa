// Adding and removing where Modules come from (the machine setting
// `module-dirs`): a folder on this machine, or a git repository, which is pinned
// to a commit. What is added is not turned on: its code runs once the user turns
// a Module of it on.
import { existsSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve, sep } from 'node:path';
import { isSeq, type Document } from 'yaml';
import { KalfaError } from './errors.ts';
import { commitAt } from './git-source.ts';
import { fetchModules, forgetModules, moduleDirs, placeOf } from './module-dirs.ts';
import { loadModuleSource, MODULE_FILE, moduleFolders, type ModuleSource } from './module-source.ts';
import { withOff } from './module-switch.ts';
import { FolderModules } from './registry.ts';
import { type GitModuleDir, loadSettings, type ModuleDir } from './settings.ts';
import { editSettings, setModules } from './settings-edit.ts';

/** How an entry of `module-dirs` reads in a line. */
export const describeDir = (dir: ModuleDir): string => (typeof dir === 'string' ? dir : `${dir.git}${dir.path ? ` ${dir.path}` : ''} at ${dir.commit.slice(0, 12)}`);

/** Whether the user means a repository: an address with a scheme, one of ssh, or a host with a path. */
const isAddress = (text: string): boolean => /^[a-z+]+:\/\/|^[\w.-]+@[\w.-]+:|\.git$/.test(text) || /^[\w-]+(\.[\w-]+)+\/[\w.-]+\/[\w.-]+$/.test(text);

const addressOf = (text: string): string => (/^[a-z+]+:\/\/|^[\w.-]+@|^[/.~]/.test(text) ? text : `https://${text}`);

/** A folder of this machine as the settings hold it: below the home folder with `~/`. */
function pathOf(dir: string, env: NodeJS.ProcessEnv): string {
	const home = env.HOME || homedir();
	return dir.startsWith(home + sep) ? `~/${dir.slice(home.length + 1)}` : dir;
}

/** The folder of a checkout that holds its Modules: itself, or `modules/` in it. */
function modulesOf(dir: GitModuleDir, env: NodeJS.ProcessEnv): GitModuleDir {
	if (dir.path || moduleFolders([placeOf(dir, env)]).length) return dir;
	return { ...dir, path: 'modules' };
}

export interface AddedModules {
	dir: ModuleDir;
	/** The commit that the same repository was at before. */
	before?: string;
	/** What it holds. */
	modules: ModuleSource[];
	written: boolean;
}

/** The entry for what the user gave: a folder, or a repository at `ref`, fetched. */
function entryFor(given: string, { ref, path }: { ref?: string; path?: string }, cwd: string, env: NodeJS.ProcessEnv): ModuleDir {
	const folder = resolve(cwd, given.replace(/^~(?=\/)/, env.HOME || homedir()));
	if (existsSync(folder) && statSync(folder).isDirectory() && !ref && !path) return pathOf(folder, env);
	if (!isAddress(given) && !existsSync(folder)) throw new KalfaError(`${given} is no folder here and no git address`);
	const git = isAddress(given) ? addressOf(given) : folder;
	const dir: GitModuleDir = { git, commit: commitAt(git, ref), ...(path && { path }) };
	fetchModules(dir, env);
	return modulesOf(dir, env);
}

const isSame = (one: ModuleDir, other: ModuleDir): boolean => (typeof one === 'string' || typeof other === 'string' ? one === other : one.git === other.git && one.path === other.path);

/** Brings the list `module-dirs` to `dirs`; an entry that stays keeps its comment. */
function setDirs(settings: Document, dirs: readonly ModuleDir[]): void {
	const list = settings.get('module-dirs', true);
	if (!dirs.length) settings.delete('module-dirs');
	else if (!isSeq(list)) settings.set('module-dirs', settings.createNode(dirs));
	else {
		const known = list.items.map((item) => ({ item, value: (item as { toJSON(): ModuleDir }).toJSON() }));
		list.items = dirs.map((dir) => known.find(({ value }) => JSON.stringify(value) === JSON.stringify(dir))?.item ?? settings.createNode(dir));
	}
}

/** Adds the Modules of a folder or of a repository; a repository that is here already moves to the commit that `ref` is at now. */
export function addModules(given: string, options: { ref?: string; path?: string; dryRun?: boolean }, cwd: string, env: NodeJS.ProcessEnv): AddedModules {
	const known = loadSettings(env)['module-dirs'] ?? [];
	const dir = entryFor(given, options, cwd, env);
	const place = placeOf(dir, env);
	const names = moduleFolders([place]);
	if (!names.length) throw new KalfaError(`${describeDir(dir)} holds no Module: a Module is a folder with a ${MODULE_FILE}, and its name is the folder's`);
	const at = known.findIndex((each) => isSame(each, dir));
	const others = moduleDirs(env).filter((each) => at < 0 || each !== placeOf(known[at]!, env));
	const twice = names.filter((name) => moduleFolders(others).includes(name));
	if (twice.length) throw new KalfaError(`kalfa has a Module ${twice.join(', ')} already (${others.find((each) => moduleFolders([each]).includes(twice[0]!))}); a name is there once`);
	const modules = names.map((name) => loadModuleSource([place], name));
	const old = at < 0 ? undefined : known[at]!;
	if (!options.dryRun) {
		editSettings(env, (settings) => setDirs(settings, at < 0 ? [...known, dir] : known.map((each, i) => (i === at ? dir : each))));
		if (old && typeof old !== 'string' && typeof dir !== 'string') forgetModules(old, env, dir.commit);
	}
	return { dir, modules, written: !options.dryRun, ...(old && typeof old !== 'string' && { before: old.commit }) };
}

export interface RemovedModules {
	dir: ModuleDir;
	/** Those of its Modules that were on for the machine, and what needed them. */
	off: string[];
	written: boolean;
}

/** Removes the folder or the repository that the user names, or that holds the Module of that name, and turns its Modules off. */
export function removeModules(given: string, { dryRun = false }: { dryRun?: boolean }, cwd: string, env: NodeJS.ProcessEnv): RemovedModules {
	const { 'module-dirs': dirs = [], modules: on } = loadSettings(env);
	const folder = pathOf(resolve(cwd, given), env);
	const named = (dir: ModuleDir) => (typeof dir === 'string' ? dir === given || dir === folder : dir.git === given || dir.git === addressOf(given));
	const dir = dirs.find(named) ?? dirs.find((each) => moduleFolders([placeOf(each, env)]).includes(given));
	if (!dir) throw new KalfaError(`no added folder or repository is or holds ${given}${dirs.length ? `; added are ${dirs.map(describeDir).join(', ')}` : ''}`);
	const registry = new FolderModules(moduleDirs(env));
	const left = moduleFolders([placeOf(dir, env)]).reduce((names, name) => withOff(names, name, registry), on ?? []);
	if (!dryRun) {
		editSettings(env, (settings) => {
			if (on) setModules(settings, left);
			setDirs(settings, dirs.filter((each) => each !== dir));
		});
		if (typeof dir !== 'string') forgetModules(dir, env);
	}
	return { dir, off: (on ?? []).filter((name) => !left.includes(name)), written: !dryRun };
}

/** Whether `dir` is one Module, or holds Modules. */
export const isModuleFolder = (dir: string): boolean => existsSync(join(dir, MODULE_FILE));
