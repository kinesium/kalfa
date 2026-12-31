import { constants, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, delimiter, dirname, join } from 'node:path';
import { isScalar, isSeq, parseDocument } from 'yaml';
import type { Adapter } from '../../adapters/adapter.ts';
import { machineCacheDir, machineConfigDir } from '../machine-paths.ts';
import { HomeBusy } from '../memory/home-lock.ts';
import { allLayers } from '../memory/home.ts';
import { allHomes, withEveryHomeLocked } from '../memory/homes.ts';
import { programsOnPath } from '../path-lookup.ts';
import { loadSettings, settingsPath } from '../settings.ts';
import { programOf } from './folder.ts';
import { HOST_READS } from './host-reads.ts';
import { Fell, Paused } from './outcome.ts';
import { type Ran, run, TRIAL_PROGRAMS } from './program.ts';
import { withThisNode } from './source.ts';

const SMOKE_MS = 360_000;
const READ_MS = 20_000;
const LOCAL_MS = 30_000;

const READS: Readonly<Record<string, string>> = { ...HOST_READS, 'setup modules': 'modules', 'setup doctor': 'harnesses' };
const PAYLOADS: Readonly<Record<string, Record<string, unknown>>> = {
	'session.start': { hook_event_name: 'SessionStart', source: 'startup' },
	'prompt.submit': { hook_event_name: 'UserPromptSubmit', prompt: 'where does the work of this repository stand' },
	'command.before': { hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command: 'git status' } },
};
const SESSION = '00000000-0000-4000-8000-000000000000';

/** Nothing in it leads to the home of the user. */
const environmentOf = (env: NodeJS.ProcessEnv, home: string, path: string | undefined): NodeJS.ProcessEnv => ({
	HOME: home,
	PATH: path,
	KALFA_NODE: process.execPath,
	GIT_CONFIG_NOSYSTEM: '1',
	GIT_TERMINAL_PROMPT: '0',
	...(env.TMPDIR && { TMPDIR: env.TMPDIR }),
	...(env.LANG && { LANG: env.LANG }),
});

/** The build installs, works and goes away again on a machine that never had kalfa. */
export function tryInEmptyHome(env: NodeJS.ProcessEnv, dir: string, limitMs = SMOKE_MS): void {
	const home = mkdtempSync(join(tmpdir(), 'kalfa-trial-'));
	try {
		const out = run(programOf(dir), ['setup', 'doctor', '--smoke'], { cwd: home, env: environmentOf(env, home, withThisNode(env).PATH), limitMs, alone: true });
		if (!out.ok) throw new Fell('empty-home', out.why);
	} finally {
		rmSync(home, { recursive: true, force: true });
	}
}

interface Copy {
	root: string;
	repository: string;
	homes: string[];
	env: NodeJS.ProcessEnv;
}

const isMissing = (path: string): boolean => !existsSync(path);
const copy = (from: string, to: string): void => cpSync(from, to, { recursive: true, dereference: true, mode: constants.COPYFILE_FICLONE });

/** The homes keep their links as they are: git and the lock have some of their own. */
const copyHome = (from: string, to: string): void => cpSync(from, to, { recursive: true, verbatimSymlinks: true, mode: constants.COPYFILE_FICLONE });

function withoutSync(path: string): void {
	if (isMissing(path)) return;
	const settings = parseDocument(readFileSync(path, 'utf8'));
	const modules = settings.get('modules');
	if (isSeq(modules)) modules.items = modules.items.filter((item) => !(isScalar(item) && item.value === 'sync'));
	writeFileSync(path, settings.toString());
}

/** Only the programs that kalfa needs, so that nothing here finds the session host. */
function toolsFor(env: NodeJS.ProcessEnv, root: string): string {
	const tools = join(root, 'tools');
	mkdirSync(tools);
	symlinkSync(process.execPath, join(tools, 'node'));
	for (const program of TRIAL_PROGRAMS) {
		const [path] = programsOnPath(env, program);
		if (path) symlinkSync(path, join(tools, program));
	}
	return [tools, '/usr/bin', '/bin', '/usr/sbin', '/sbin'].join(delimiter);
}

const filesBelow = (dir: string): number => readdirSync(dir, { recursive: true }).length;

/** A repository of the project that has the most in memory. */
function repositoryOfLargest(root: string, homes: readonly string[], env: NodeJS.ProcessEnv): string {
	const projects = homes.flatMap(allLayers).filter(({ name }) => name === 'project');
	const [largest] = projects.map(({ label, dir }) => ({ label, files: filesBelow(dir) })).sort((a, b) => b.files - a.files);
	const key = largest?.label ?? 'local/trial';
	const dir = join(root, basename(key));
	const git = (...args: string[]) => run('git', args, { cwd: root, env, limitMs: LOCAL_MS });
	git('init', '--quiet', dir);
	if (!key.startsWith('local/')) git('-C', dir, 'remote', 'add', 'origin', `https://${key}.git`);
	return dir;
}

/** What this machine has of kalfa, in a throwaway home from which no git reaches a remote. */
function copyOfMachine(env: NodeJS.ProcessEnv, adapters: Iterable<Adapter>, root: string): Copy {
	const home = join(root, 'home');
	const there: NodeJS.ProcessEnv = { ...environmentOf(env, home, toolsFor(env, root)), GIT_ALLOW_PROTOCOL: 'none' };
	mkdirSync(home);
	if (existsSync(machineConfigDir(env))) copy(machineConfigDir(env), machineConfigDir(there));
	withoutSync(settingsPath(there));
	for (const dir of loadSettings(env)['module-dirs'] ?? []) {
		if (typeof dir !== 'string' || !dir.startsWith('~/') || !env.HOME || isMissing(join(env.HOME, dir.slice(2)))) continue;
		mkdirSync(dirname(join(home, dir.slice(2))), { recursive: true });
		symlinkSync(join(env.HOME, dir.slice(2)), join(home, dir.slice(2)));
	}
	const pinned = join(machineCacheDir(env), 'sources');
	if (existsSync(pinned)) copy(pinned, join(machineCacheDir(there), 'sources'));
	for (const { user } of adapters) {
		const settings = user && env.HOME && join(env.HOME, user.settings);
		if (settings && existsSync(settings)) copy(settings, join(home, user.settings));
	}
	const homes = allHomes(there);
	withEveryHomeLocked(env, () => allHomes(env).forEach((from, i) => existsSync(from) && copyHome(from, homes[i]!)));
	const known = homes.filter((dir) => existsSync(dir));
	return { root, homes: known, env: there, repository: repositoryOfLargest(root, known, there) };
}

function filesOf(homes: readonly string[]): Map<string, string> {
	const files = new Map<string, string>();
	for (const home of homes) {
		for (const name of readdirSync(home, { recursive: true, encoding: 'utf8' })) {
			if (name === '.git' || name.startsWith('.git/')) continue;
			const { mtimeMs, size } = statSync(join(home, name), { throwIfNoEntry: false }) ?? {};
			files.set(join(basename(home), name), `${mtimeMs} ${size}`);
		}
	}
	return files;
}

function firstDifference(before: ReadonlyMap<string, string>, after: ReadonlyMap<string, string>): string | undefined {
	return [...new Set([...before.keys(), ...after.keys()])].find((path) => before.get(path) !== after.get(path));
}

/** The items of the document that a read prints; none when it prints no such document. */
function itemsOf({ ok, stdout }: Ran, list: string): unknown[] | undefined {
	if (!ok) return undefined;
	try {
		const items = (JSON.parse(stdout) as Record<string, unknown>)[list];
		return Array.isArray(items) ? items : undefined;
	} catch {
		return undefined;
	}
}

function answersHook({ ok, stdout }: Ran): boolean {
	if (!ok) return false;
	try {
		return !stdout.trim() || typeof JSON.parse(stdout) === 'object';
	} catch {
		return false;
	}
}

/**
 * The build reads a copy of this machine's memory and settings. What the live
 * build cannot do there either is not held against it.
 */
export function tryOnMemory(env: NodeJS.ProcessEnv, adapters: readonly Adapter[], liveDir: string, dir: string): void {
	const root = mkdtempSync(join(tmpdir(), 'kalfa-trial-'));
	try {
		const machine = copyOfMachine(env, adapters, root);
		const call = (build: string, program: string, args: readonly string[], input?: string) =>
			run(join(build, 'dist', program), args, { cwd: machine.repository, env: machine.env, limitMs: READ_MS, input, alone: true });
		const kalfa = (build: string, ...args: string[]) => call(build, 'kalfa', args);

		const before = filesOf(machine.homes);
		const reads = Object.entries(READS).map(([command, list]) => {
			const args = [...command.split(' '), '--json'];
			const out = kalfa(dir, ...args);
			return { command, list, args, out, items: itemsOf(out, list) };
		});
		const changed = firstDifference(before, filesOf(machine.homes));
		if (changed) throw new Fell('memory', `a command that only reads changed ${changed}`);
		for (const { command, list, args, out, items } of reads) {
			if (items?.length) continue;
			const live = itemsOf(kalfa(liveDir, ...args), list);
			if (!items && live) throw new Fell('memory', `kalfa ${command} --json gives no ${list}${out.ok ? '' : `: ${out.why}`}`);
			if (live?.length) throw new Fell('memory', `kalfa ${command} --json finds none of the ${live.length} ${list} that are there`);
		}

		const either = (what: string, passes: (build: string) => Ran | undefined) => {
			const failed = passes(dir);
			if (failed && !passes(liveDir)) throw new Fell('memory', `${what}: ${failed.why}`);
		};
		either('kalfa setup install --dry-run', (build) => {
			const out = kalfa(build, 'setup', 'install', '--dry-run');
			return out.ok ? undefined : out;
		});
		for (const { name } of adapters.filter(({ user }) => user)) {
			for (const [event, payload] of Object.entries(PAYLOADS)) {
				const input = JSON.stringify({ session_id: SESSION, transcript_path: join(root, 'transcript.jsonl'), cwd: machine.repository, ...payload });
				either(`the hook ${event}`, (build) => {
					const out = call(build, 'kalfa-hook', [name, event], input);
					return answersHook(out) ? undefined : out;
				});
			}
		}
		const state = kalfa(dir, 'setup', 'update', 'state', '--json');
		if (!answersHook(state) || !state.stdout.trim()) throw new Fell('memory', `kalfa setup update state --json, with which the next build comes: ${state.why}`);
	} catch (error) {
		throw error instanceof HomeBusy ? new Paused({ state: 'waiting', reason: 'the memory was in use, so there was no copy of it for the trial' }) : error;
	} finally {
		rmSync(root, { recursive: true, force: true });
	}
}
