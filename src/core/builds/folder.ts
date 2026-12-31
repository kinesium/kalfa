import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, readlinkSync, renameSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { z } from 'zod';
import { machineDataDir } from '../machine-paths.ts';
import { samePath } from '../same-path.ts';

export const commitField = z.string().regex(/^[0-9a-f]{40}$/);

const CURRENT = 'current';
const ON_TRIAL = '.new';
const DESCRIPTION = 'build.json';
const descriptionSchema = z.object({ commit: commitField, branch: z.string().optional() });
const packageSchema = z.object({ version: z.string() });

export type Description = z.infer<typeof descriptionSchema>;

export interface Build extends Partial<Description> {
	name: string;
	dir: string;
	version: string;
	/** When it last went live. */
	since: Date;
}

/** The folder of versions, which install.sh makes. */
export const versionsFolder = (env: NodeJS.ProcessEnv): string => join(machineDataDir(env), 'app');
export const currentLink = (env: NodeJS.ProcessEnv): string => join(versionsFolder(env), CURRENT);
export const programOf = (dir: string): string => join(dir, 'dist', 'kalfa');
export const runsFromVersions = (env: NodeJS.ProcessEnv, root: string): boolean => existsSync(currentLink(env)) && samePath(dirname(root), versionsFolder(env));

/** Whether the kalfa in `root` was built from a commit, as a dev build or a try, and is no release. */
export const isDevBuild = (root: string): boolean => existsSync(join(root, DESCRIPTION));

const jsonAt = (path: string): unknown => JSON.parse(readFileSync(path, 'utf8'));

function buildAt(dir: string, since: Date): Build | undefined {
	try {
		const { version } = packageSchema.parse(jsonAt(join(dir, 'package.json')));
		const path = join(dir, DESCRIPTION);
		return { name: basename(dir), dir, version, since, ...(existsSync(path) && descriptionSchema.parse(jsonAt(path))) };
	} catch {
		return undefined;
	}
}

export function liveBuild(env: NodeJS.ProcessEnv): Build | undefined {
	const link = currentLink(env);
	if (!lstatSync(link, { throwIfNoEntry: false })?.isSymbolicLink()) return undefined;
	return buildAt(join(versionsFolder(env), basename(readlinkSync(link))), lstatSync(link).mtime);
}

function otherVersions(env: NodeJS.ProcessEnv): string[] {
	const folder = versionsFolder(env);
	const live = liveBuild(env)?.name;
	return readdirSync(folder).filter((name) => name !== live && name !== CURRENT);
}

/** The build that `kalfa setup update back` goes to: the last one that was live before, without a try and without the commits that fell. */
export function buildBefore(env: NodeJS.ProcessEnv, fallen: readonly { commit: string }[]): Build | undefined {
	if (!existsSync(versionsFolder(env))) return undefined;
	return otherVersions(env)
		.filter((name) => !name.endsWith(ON_TRIAL))
		.map((name) => join(versionsFolder(env), name))
		.flatMap((dir) => buildAt(dir, statSync(dir).mtime) ?? [])
		.filter(({ commit, branch }) => branch === undefined && !fallen.some((fall) => fall.commit === commit))
		.sort((a, b) => b.since.getTime() - a.since.getTime())[0];
}

/** An empty folder for a build that no session runs before its trial is over. */
export function folderOnTrial(env: NodeJS.ProcessEnv, commit: string): string {
	const dir = join(versionsFolder(env), `dev-${commit.slice(0, 12)}${ON_TRIAL}`);
	rmSync(dir, { recursive: true, force: true });
	mkdirSync(dir, { recursive: true });
	return dir;
}

export const describeBuild = (dir: string, description: Description): void => writeFileSync(join(dir, DESCRIPTION), `${JSON.stringify(description)}\n`);

/** Gives a build that passed its trial its name; returns the folder. */
export function acceptBuild(onTrial: string): string {
	const dir = onTrial.slice(0, -ON_TRIAL.length);
	rmSync(dir, { recursive: true, force: true });
	renameSync(onTrial, dir);
	return dir;
}

export function makeLive(env: NodeJS.ProcessEnv, dir: string, now = new Date()): void {
	const link = `${currentLink(env)}.${process.pid}`;
	utimesSync(dir, now, now);
	rmSync(link, { force: true });
	symlinkSync(basename(dir), link);
	renameSync(link, currentLink(env));
}

/** Takes every version away but the live one and `kept`. */
export function removeOldVersions(env: NodeJS.ProcessEnv, kept: readonly (Build | undefined)[]): void {
	for (const name of otherVersions(env)) if (!kept.some((build) => build?.name === name)) rmSync(join(versionsFolder(env), name), { recursive: true, force: true });
}
