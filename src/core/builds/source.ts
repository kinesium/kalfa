import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { delimiter, dirname, join } from 'node:path';
import { machineCacheDir } from '../machine-paths.ts';
import { onlyPages } from '../pages.ts';
import { onPath } from '../path-lookup.ts';
import { describeBuild, folderOnTrial } from './folder.ts';
import { Overran, type Ran, run } from './program.ts';
import { Fell, Paused } from './outcome.ts';

const REPOSITORY = 'https://github.com/kinesium/kalfa';
export const DEVELOP = 'develop';

const ASK_MS = 10_000;
const LOCAL_MS = 30_000;
const DOWNLOAD_MS = 60_000;
const PACKAGES_MS = 180_000;
const BUILD_MS = 60_000;

const COPY = 'source.git';
const WORK = 'work-';

const NOT_FOR_A_BUILD = /^(?:GIT_|KALFA_|BOOSTER_|CLAUDE|NODE_ENV$|NODE_OPTIONS$|npm_(?!config_))/;

/** The environment of the user's own programs, without what the session or the program around this call set. */
export const ownEnvironment = (env: NodeJS.ProcessEnv): NodeJS.ProcessEnv => Object.fromEntries(Object.entries(env).filter(([name]) => !NOT_FOR_A_BUILD.test(name)));

/** The same with the Node of this kalfa first. */
export const withThisNode = (env: NodeJS.ProcessEnv): NodeJS.ProcessEnv => ({ ...ownEnvironment(env), PATH: [dirname(process.execPath), env.PATH].filter(Boolean).join(delimiter) });

const buildsCache = (env: NodeJS.ProcessEnv): string => join(machineCacheDir(env), 'builds');
const copyOf = (env: NodeJS.ProcessEnv): string => join(buildsCache(env), COPY);
const repositoryOf = (env: NodeJS.ProcessEnv): string => env.KALFA_REPOSITORY || REPOSITORY;

const PUBLIC = ['-c', 'credential.helper=', '-c', 'gc.auto=0'];
const git = (env: NodeJS.ProcessEnv, args: readonly string[], limitMs = LOCAL_MS): Ran =>
	run('git', [...PUBLIC, ...args], { cwd: buildsCache(env), env: { ...ownEnvironment(env), GIT_TERMINAL_PROMPT: '0', LC_ALL: 'C' }, limitMs, alone: true });
const inCopy = (env: NodeJS.ProcessEnv, args: readonly string[], limitMs?: number): Ran => git(env, ['--git-dir', copyOf(env), ...args], limitMs);

const offline = (reason: string): Paused => new Paused({ state: 'offline', reason });

function orOffline(what: string, ask: () => Ran): Ran {
	try {
		return ask();
	} catch (error) {
		throw error instanceof Overran ? offline(`${what}: ${error.message}`) : error;
	}
}

export function needPrograms(env: NodeJS.ProcessEnv): void {
	const missing = ['git', 'npm', 'tar'].filter((program) => !onPath(withThisNode(env), program));
	if (missing.length) throw new Paused({ state: 'blocked', kind: 'program', reason: `a dev build needs ${missing.join(' and ')}, which ${missing.length > 1 ? 'are' : 'is'} not on PATH` });
	if (!process.features.typescript) throw new Paused({ state: 'blocked', kind: 'program', reason: `a dev build needs Node 24, and this is ${process.version}` });
}

export const isBranchName = (env: NodeJS.ProcessEnv, name: string): boolean => {
	mkdirSync(buildsCache(env), { recursive: true });
	return git(env, ['check-ref-format', `refs/heads/${name}`]).ok;
};

/** The commit of each of the branches on GitHub now; one that is not there has none. */
export function askForTips(env: NodeJS.ProcessEnv, branches: readonly string[]): Map<string, string> {
	mkdirSync(buildsCache(env), { recursive: true });
	const refs = new Map(branches.map((branch) => [`refs/heads/${branch}`, branch]));
	const out = orOffline('GitHub', () => git(env, ['ls-remote', '--', repositoryOf(env), ...refs.keys()], ASK_MS));
	if (!out.ok) throw offline(`GitHub: ${out.why}`);
	return new Map(out.stdout.split('\n').flatMap((line) => {
		const [commit = '', ref = ''] = line.split('\t');
		const branch = refs.get(ref);
		return branch ? [[branch, commit] as const] : [];
	}));
}

const has = (env: NodeJS.ProcessEnv, commit: string): boolean => existsSync(copyOf(env)) && inCopy(env, ['cat-file', '-e', `${commit}^{commit}`]).ok;

function fetch(env: NodeJS.ProcessEnv, branch: string): Ran {
	if (!existsSync(copyOf(env))) git(env, ['init', '--quiet', '--bare', copyOf(env)]);
	return orOffline('GitHub', () => inCopy(env, ['fetch', '--quiet', '--no-tags', '--', repositoryOf(env), `+refs/heads/${branch}:refs/kalfa/${branch === DEVELOP ? 'develop' : 'try'}`], DOWNLOAD_MS));
}

/** Brings `commit`, the tip of `branch`, into the source copy. A copy that a killed run left broken is made again. */
export function download(env: NodeJS.ProcessEnv, branch: string, commit: string): void {
	if (has(env, commit)) return;
	let out = fetch(env, branch);
	if (!out.ok && out.stderr.includes(copyOf(env))) {
		rmSync(copyOf(env), { recursive: true, force: true });
		out = fetch(env, branch);
	}
	if (!out.ok) throw offline(`GitHub: ${out.why}`);
	if (!has(env, commit)) throw new Paused({ state: 'waiting', reason: `${branch} moved on while its commit was fetched` });
}

/** Whether `commit` is in the history of `tip`; not for one that the source copy does not have. */
export const isIn = (env: NodeJS.ProcessEnv, commit: string, tip: string): boolean => commit === tip || inCopy(env, ['merge-base', '--is-ancestor', commit, tip]).ok;

/** Whether two commits make the same kalfa: they differ in nothing, or in pages alone. */
export function isSameKalfa(env: NodeJS.ProcessEnv, one: string | undefined, other: string): boolean {
	if (one === other) return true;
	if (!one) return false;
	const out = inCopy(env, ['diff', '--name-only', '--no-renames', '-z', one, other]);
	if (!out.ok) return false;
	const paths = out.stdout.split('\0').filter(Boolean);
	return !paths.length || onlyPages(paths);
}

function orFell(out: Ran, what: string): void {
	if (!out.ok) throw new Fell('build', `${what}: ${out.why}`);
}

/** Builds `commit` in an empty folder and unpacks its package beside the live build; returns that folder. */
export function build(env: NodeJS.ProcessEnv, commit: string, branch?: string): string {
	const cache = buildsCache(env);
	for (const name of readdirSync(cache)) if (name.startsWith(WORK)) rmSync(join(cache, name), { recursive: true, force: true });
	const work = mkdtempSync(join(cache, WORK));
	try {
		const [source, archive, packed] = [join(work, 'source'), join(work, 'source.tar'), join(work, 'packed')];
		mkdirSync(source);
		const here = (program: string, args: string[], limitMs: number) => run(program, args, { cwd: source, env: withThisNode(env), limitMs });
		const taken = inCopy(env, ['archive', '--format=tar', '-o', archive, commit]);
		if (!taken.ok) throw new Paused({ state: 'waiting', reason: `git archive: ${taken.why}` });
		orFell(here('tar', ['-xf', archive], LOCAL_MS), 'tar');
		const packages = here('npm', ['ci', '--no-audit', '--no-fund', '--prefer-offline'], PACKAGES_MS);
		if (!packages.ok) throw offline(`npm ci: ${packages.why}`);
		orFell(here('npm', ['run', 'build'], BUILD_MS), 'npm run build');
		orFell(here('npm', ['run', 'pack', '--', packed], BUILD_MS), 'npm run pack');
		const file = readdirSync(packed).find((name) => name.endsWith('.tar.gz'));
		if (!file) throw new Fell('build', 'npm run pack made no package');
		const dir = folderOnTrial(env, commit);
		orFell(here('tar', ['-xzf', join(packed, file), '-C', dir], LOCAL_MS), 'tar');
		describeBuild(dir, { commit, ...(branch && { branch }) });
		return dir;
	} finally {
		rmSync(work, { recursive: true, force: true });
	}
}
