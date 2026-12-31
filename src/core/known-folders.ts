// Where the repositories of this machine are, by their project keys: kalfa
// remembers the folder of each one that a session started in, so that a session
// in one repository can start work in another. booster has a list of its own.
// A folder keeps the keys that it had before, since the memory under them waits
// for the user's answer when its origin changes (memory/moved-origin.ts).
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';
import { machineDataDir } from './machine-paths.ts';
import { projectKey } from './memory/home.ts';
import { mainCheckout } from './private-dir.ts';
import { writeWhole } from './whole-file.ts';

/** The keys of each folder, the present one first; the folder of the last session start is the last one. */
const foldersSchema = z.record(z.string(), z.array(z.string()).min(1));
type Folders = z.infer<typeof foldersSchema>;

const pathOf = (env: NodeJS.ProcessEnv): string => join(machineDataDir(env), 'folders.json');

function known(env: NodeJS.ProcessEnv): Folders {
	try {
		return foldersSchema.parse(JSON.parse(readFileSync(pathOf(env), 'utf8')));
	} catch {
		return {};
	}
}

function keep(env: NodeJS.ProcessEnv, before: Folders, folder: string, keys: string[]): void {
	if (Object.keys(before).at(-1) === folder && before[folder]!.join() === keys.join()) return;
	const { [folder]: _, ...others } = before;
	writeWhole(pathOf(env), `${JSON.stringify({ ...others, [folder]: keys }, null, 2)}\n`);
}

/** Keeps where the repository of the checkout `root` is. */
export function rememberFolder(env: NodeJS.ProcessEnv, root: string): void {
	const [key, folder, folders] = [projectKey(root), mainCheckout(root), known(env)];
	keep(env, folders, folder, [key, ...(folders[folder] ?? []).filter((each) => each !== key)]);
}

/** The keys that the repository of the checkout `root` had before, the latest first. */
export function earlierKeys(env: NodeJS.ProcessEnv, root: string): string[] {
	const key = projectKey(root);
	return (known(env)[mainCheckout(root)] ?? []).filter((each) => each !== key);
}

/** Drops an earlier key of the repository of the checkout `root`. */
export function forgetKey(env: NodeJS.ProcessEnv, root: string, key: string): void {
	const [folder, folders] = [mainCheckout(root), known(env)];
	const keys = (folders[folder] ?? []).filter((each) => each !== key);
	if (keys.length) keep(env, folders, folder, keys);
}

/** Every repository of this machine that a session started in and that is there: its key and its folder. */
export function allFolders(env: NodeJS.ProcessEnv): Map<string, string> {
	const keys = new Set(Object.values(known(env)).map(([key]) => key!));
	return new Map([...keys].flatMap((key) => (folderOfProject(env, key) === undefined ? [] : [[key, folderOfProject(env, key)!]])));
}

/** The folders of the repositories with the key `key` that are there and still have it, the one of the last session start last. */
export const foldersOfProject = (env: NodeJS.ProcessEnv, key: string): string[] =>
	Object.entries(known(env)).flatMap(([folder, [now]]) => (now === key && existsSync(folder) && projectKey(folder) === key ? [folder] : []));

/** The folder of the repository with the key `key`; none when no session started in it, or when it moved. */
export const folderOfProject = (env: NodeJS.ProcessEnv, key: string): string | undefined => foldersOfProject(env, key).at(-1);
