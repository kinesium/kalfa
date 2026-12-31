// The folders that a build and its trial need for a while. They lie in kalfa's
// cache, where one run at a time works, so what is there when a run starts is
// what a killed one left.
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { machineCacheDir } from '../machine-paths.ts';

const PREFIXES = { build: 'work-', trial: 'kalfa-trial-' } as const;

export const buildsCache = (env: NodeJS.ProcessEnv): string => join(machineCacheDir(env), 'builds');

export function workFolder(env: NodeJS.ProcessEnv, use: keyof typeof PREFIXES): string {
	mkdirSync(buildsCache(env), { recursive: true });
	return mkdtempSync(join(buildsCache(env), PREFIXES[use]));
}

/** A program that outlived the killed run can still write there; what cannot be removed now is left to the next run. */
export function removeLeftFolders(env: NodeJS.ProcessEnv, tell: (line: string) => void): void {
	const cache = buildsCache(env);
	if (!existsSync(cache)) return;
	for (const name of readdirSync(cache)) {
		if (!Object.values(PREFIXES).some((prefix) => name.startsWith(prefix))) continue;
		try {
			rmSync(join(cache, name), { recursive: true, force: true, maxRetries: 3 });
		} catch (error) {
			tell(`a killed run left ${join(cache, name)}, which cannot be removed now: ${(error as Error).message}`);
		}
	}
}
