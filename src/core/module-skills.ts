// The skills of a Module as folders on this machine: its own ones where they
// are, and the pinned third-party ones composed with their Overlay
// (third-party.ts) into kalfa's data folder, by the hash of what is in them.
import { existsSync, mkdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { SkillBundle } from './build.ts';
import { machineDataDir } from './machine-paths.ts';
import type { ModuleSource } from './module-source.ts';
import { cacheRoot, composeThirdParty, treeHash } from './third-party.ts';

export interface SkillFolder {
	name: string;
	dir: string;
}

/** The folder that holds the composed skill; written once for what is in it. */
function composedFolder({ name, files }: SkillBundle, env: NodeJS.ProcessEnv): string {
	const dir = join(machineDataDir(env), 'skills', treeHash(files).slice(0, 16), name);
	if (existsSync(dir)) return dir;
	const partial = `${dir}.partial-${process.pid}`;
	rmSync(partial, { recursive: true, force: true });
	for (const [path, content] of files) {
		mkdirSync(dirname(join(partial, path)), { recursive: true });
		writeFileSync(join(partial, path), content);
	}
	renameSync(partial, dir);
	return dir;
}

/** The skills of the Module. A pinned one is fetched when it is not on this machine yet, but never when `offline`. */
export const skillFolders = (source: ModuleSource, env: NodeJS.ProcessEnv, offline = false): SkillFolder[] => [
	...source.skills,
	...source.manifest['third-party'].map((pin) => ({ name: pin.name, dir: composedFolder(composeThirdParty(source, pin, cacheRoot(env), offline).bundle, env) })),
];
