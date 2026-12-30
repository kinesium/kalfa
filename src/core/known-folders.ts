// Where the repositories of this machine are, by their project keys: kalfa
// remembers the folder of each one that a session started in, so that a session
// in one repository can start work in another. booster has a list of its own.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';
import { machineCacheDir } from './machine-paths.ts';
import { projectKey } from './memory/home.ts';
import { mainCheckout } from './private-dir.ts';

const foldersSchema = z.record(z.string(), z.string());

const pathOf = (env: NodeJS.ProcessEnv): string => join(machineCacheDir(env), 'folders.json');

function known(env: NodeJS.ProcessEnv): Record<string, string> {
	try {
		return foldersSchema.parse(JSON.parse(readFileSync(pathOf(env), 'utf8')));
	} catch {
		return {};
	}
}

/** Keeps where the repository of the checkout `root` is; returns the key that it had there before, when that was another one. */
export function rememberFolder(env: NodeJS.ProcessEnv, root: string): string | undefined {
	const [key, folder] = [projectKey(root), mainCheckout(root)];
	const folders = known(env);
	if (folders[key] === folder) return undefined;
	const [before] = Object.entries(folders).find(([, at]) => at === folder) ?? [];
	const { [before ?? '']: _, ...others } = folders;
	mkdirSync(machineCacheDir(env), { recursive: true });
	writeFileSync(pathOf(env), `${JSON.stringify({ ...others, [key]: folder }, null, 2)}\n`);
	return before;
}

/** The folder of the repository with the key `key`; none when no session started in it, or when it moved. */
export function folderOfProject(env: NodeJS.ProcessEnv, key: string): string | undefined {
	const folder = known(env)[key];
	return folder && existsSync(folder) && projectKey(folder) === key ? folder : undefined;
}
