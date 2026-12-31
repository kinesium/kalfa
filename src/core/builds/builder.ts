import { existsSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';
import type { Adapter } from '../../adapters/adapter.ts';
import { KalfaError } from '../errors.ts';
import { withinLimit, withoutLimit } from '../git-limit.ts';
import { installStatePath } from '../install.ts';
import { loadSettings } from '../settings.ts';
import { acceptBuild, type Build, buildBefore, currentLink, describeBuild, liveBuild, makeLive, programOf, removeOldVersions, runsFromVersions } from './folder.ts';
import { Fell, Paused, RefusedBuild } from './outcome.ts';
import { Overran, run } from './program.ts';
import { askForTips, build, DEVELOP, download, isBranchName, isIn, isSameKalfa, needPrograms, ownEnvironment } from './source.ts';
import { asOnlyRun, type BuildsState, changeBuilds, type Fall, followedKind, type HarnessChanges, type Pause, readBuilds, type Step } from './state.ts';
import { tryInEmptyHome, tryOnMemory } from './trial.ts';
import { removeLeftFolders } from './work-folder.ts';

export interface Builder {
	env: NodeJS.ProcessEnv;
	/** The package folder of the kalfa that runs this. */
	root: string;
	adapters: readonly Adapter[];
	tell(line: string): void;
	/** The most that the trial in an empty home may take. */
	smokeMs?: number;
}

const RUN_MS = 10 * 60_000;
const INSTALL_MS = 60_000;
export const INSTALL_PAGE = 'https://github.com/kinesium/kalfa#installing';

const now = (): string => new Date().toISOString();
const short = (commit: string): string => commit.slice(0, 12);
const isSamePause = (a: Pause, b: Omit<Pause, 'since'>): boolean => a.state === b.state && a.kind === b.kind && a.reason === b.reason;

function pause(env: NodeJS.ProcessEnv, next: Omit<Pause, 'since'>): void {
	changeBuilds(env, (state) => {
		const since = state.pause && isSamePause(state.pause, next) ? state.pause.since : now();
		state.pause = { ...next, since };
	});
}

const block = (kind: Pause['kind'], reason: string, wayOut?: string): Paused => new Paused({ state: 'blocked', kind, reason, ...(wayOut && { 'way-out': wayOut }) });

/** The live build, on a machine that can build. */
function readyBuild({ env, root }: Builder): Build {
	const live = runsFromVersions(env, root) ? liveBuild(env) : undefined;
	if (!live) throw block('not-installed', `kalfa runs from ${root} here, not from its folder of versions`, `install a release first: ${INSTALL_PAGE}`);
	try {
		loadSettings(env);
	} catch (error) {
		throw error instanceof KalfaError ? block('settings', error.message) : error;
	}
	needPrograms(env);
	return live;
}

const doctorSchema = z.object({ harnesses: z.array(z.object({ name: z.string(), changes: z.array(z.string()) })) });

interface Installed {
	changes: HarnessChanges[];
	/** Why the hooks and skills could not be put into the harnesses. */
	failed?: string;
}

/** Puts the hooks and skills of the live build into the harnesses. */
function installLive(env: NodeJS.ProcessEnv): Installed {
	if (!existsSync(installStatePath(env))) return { changes: [] };
	const live = currentLink(env);
	const kalfa = (...args: string[]) => run(programOf(live), args, { cwd: live, env: ownEnvironment(env), limitMs: INSTALL_MS });
	try {
		const doctor = kalfa('setup', 'doctor', '--json');
		const changes = doctor.ok ? doctorSchema.parse(JSON.parse(doctor.stdout)).harnesses.filter((harness) => harness.changes.length) : [];
		const install = kalfa('setup', 'install');
		return { changes, ...(!install.ok && { failed: install.why }) };
	} catch (error) {
		return { changes: [], failed: (error as Error).message };
	}
}

function switchTo(env: NodeJS.ProcessEnv, dir: string): Installed {
	makeLive(env, dir);
	return installLive(env);
}

function noteLive(env: NodeJS.ProcessEnv, state: BuildsState, changes: HarnessChanges[]): void {
	delete state.switching;
	delete state.pause;
	delete state.installed;
	if (changes.length) state.installed = { live: liveBuild(env)!.name, harnesses: changes };
}

function goLive({ env }: Builder, live: Build, onTrial: string): void {
	let fault: string | undefined;
	changeBuilds(env, (state, keep) => {
		if (liveBuild(env)?.name !== live.name) throw new Paused({ state: 'waiting', reason: 'another build went live during the trial' });
		const before = live.branch === undefined ? live : buildBefore(env, state.fallen);
		const dir = acceptBuild(onTrial);
		delete state.fell;
		delete state.overran;
		state.switching = true;
		keep();
		let { changes, failed } = switchTo(env, dir);
		if (failed) {
			// A machine on which the live build fails in the same way is the cause itself.
			if (!switchTo(env, live.dir).failed) {
				rmSync(dir, { recursive: true, force: true });
				delete state.switching;
				fault = failed;
				return;
			}
			({ changes } = switchTo(env, dir));
		}
		removeOldVersions(env, [live, before]);
		noteLive(env, state, changes);
	});
	if (fault) throw new Fell('install', fault);
}

/** Ends the switch of a run that was killed in it. */
function endSwitch({ env, tell }: Builder): void {
	if (!readBuilds(env).switching) return;
	changeBuilds(env, (state) => {
		if (!state.switching) return;
		const { changes, failed } = installLive(env);
		if (failed) return tell(`a run was killed in its switch, and kalfa setup install fails now, so the next run does it again: ${failed}`);
		noteLive(env, state, changes);
		tell('a run was killed in its switch; its kalfa setup install is done now');
	});
}

function noteFall(env: NodeJS.ProcessEnv, fall: Fall): void {
	changeBuilds(env, (state) => addFall(state, fall));
}

function addFall(state: BuildsState, fall: Fall): void {
	state.fell = fall;
	state.fallen = [...state.fallen.filter(({ commit }) => commit !== fall.commit), fall];
	delete state.overran;
	delete state.pause;
}

/** Whether `commit` ran out of time before; the next time is then a fall. */
function overranBefore(env: NodeJS.ProcessEnv, commit: string): boolean {
	const before = readBuilds(env).overran === commit;
	if (!before) changeBuilds(env, (state) => void (state.overran = commit));
	return before;
}

/** Builds and tries `commit` and makes it the live one; false when it fell. */
function bring(on: Builder, live: Build, commit: string, branch?: string): boolean {
	const { env, tell } = on;
	let step: Step = 'build';
	let dir: string | undefined;
	const fell = (at: Step, reason: string): false => {
		noteFall(env, { commit, ...(branch && { branch }), at: now(), step: at, reason });
		tell(`${short(commit)} fell (${at}): ${reason}`);
		return false;
	};
	try {
		tell(`building ${short(commit)}${branch ? ` of ${branch}` : ''}`);
		dir = build(env, commit, branch);
		step = 'empty-home';
		tell('its trial in an empty home');
		tryInEmptyHome(env, dir, on.smokeMs);
		step = 'memory';
		tell('its trial on a copy of the memory');
		tryOnMemory(env, on.adapters, live.dir, dir);
		step = 'install';
		withoutLimit(() => goLive(on, live, dir!));
		tell(`${short(commit)} is live`);
		return true;
	} catch (error) {
		if (dir && step !== 'install' && !existsSync(dir)) throw new Paused({ state: 'waiting', reason: 'an install took the build on trial away' });
		if (error instanceof Fell) return fell(error.step, error.message);
		if (!(error instanceof Overran)) throw error;
		if (overranBefore(env, commit)) return fell(step, `${error.message}, for the second time`);
		throw new Paused({ state: 'waiting', reason: `${short(commit)} ran out of time (${step}): ${error.message}; it gets one more go` });
	} finally {
		if (dir) rmSync(dir, { recursive: true, force: true });
	}
}

const stand = (env: NodeJS.ProcessEnv, state: 'newest' | 'held', change: (state: BuildsState) => void = () => {}): void =>
	changeBuilds(env, (builds) => {
		builds.standing = { live: liveBuild(env)!.name, state };
		delete builds.pause;
		change(builds);
	});

function lookFor(env: NodeJS.ProcessEnv, branches: readonly string[]): { newest: string; tips: Map<string, string> } {
	const tips = askForTips(env, [DEVELOP, ...branches]);
	const newest = tips.get(DEVELOP);
	if (!newest) throw new Paused({ state: 'offline', reason: `GitHub names no branch ${DEVELOP}` });
	changeBuilds(env, (state) => {
		state.newest = newest;
		state.looked = now();
	});
	download(env, DEVELOP, newest);
	return { newest, tips };
}

/** Whether the live try goes on; one that is in develop is a dev build from then on. */
function isStillTry(env: NodeJS.ProcessEnv, { dir, commit, branch }: Build, newest: string, tips: ReadonlyMap<string, string>): boolean {
	if (!commit || branch === undefined) return false;
	const tip = tips.get(branch);
	if (![commit, ...(tip ? [tip] : [])].some((each) => isIn(env, each, newest))) return true;
	describeBuild(dir, { commit });
	return false;
}

/** Runs `work` with the live build as the only run on this machine, after what a killed one left is put right; false while another one goes on. What stops it without a fault of a commit is noted. */
function asRun(on: Builder, work: (live: Build) => void): boolean {
	const ran = asOnlyRun(on.env, () => {
		try {
			withinLimit(Date.now() + RUN_MS, () => {
				removeLeftFolders(on.env, on.tell);
				const live = readyBuild(on);
				endSwitch(on);
				work(live);
			});
		} catch (error) {
			if (error instanceof RefusedBuild || !(error instanceof KalfaError)) throw error;
			const why = error instanceof Paused ? error.pause : ({ state: 'waiting', reason: error.message } as const);
			pause(on.env, why);
			on.tell(why.reason);
		}
	});
	return ran !== undefined;
}

/** Brings kalfa to the newest develop; false while another run goes on. */
export function bringNewest(on: Builder, { again = false } = {}): boolean {
	const { env } = on;
	return asRun(on, (live) => {
		const { newest, tips } = lookFor(env, live.branch === undefined ? [] : [live.branch]);
		if (isStillTry(env, live, newest, tips)) return changeBuilds(env, (state) => void delete state.pause);
		if (isSameKalfa(env, live.commit, newest)) return stand(env, 'newest');
		const isSame = ({ commit }: Fall) => isSameKalfa(env, commit, newest);
		const fall = readBuilds(env).fallen.findLast(isSame);
		if (fall && !again) return stand(env, 'held', (state) => void (state.fell = fall));
		if (fall) changeBuilds(env, (state) => void (state.fallen = state.fallen.filter((each) => !isSame(each))));
		stand(env, bring(on, live, newest) ? 'newest' : 'held');
	});
}

/** Makes the tip of a branch the live build, before it is in develop. */
export function tryBranch(on: Builder, branch: string): void {
	const { env } = on;
	if (followedKind(env) === 'release') throw new RefusedBuild('follows-release', 'this machine follows the releases, so it makes no builds; kalfa setup update follow dev changes that');
	const ran = asRun(on, (live) => {
		if (!isBranchName(env, branch)) throw new RefusedBuild('no-branch', `'${branch}' is no name of a branch`);
		const { newest, tips } = lookFor(env, [branch]);
		const commit = tips.get(branch);
		if (!commit) throw new RefusedBuild('no-branch', `there is no branch ${branch} on GitHub`);
		if (commit !== newest) download(env, branch, commit);
		if (isIn(env, commit, newest)) throw new RefusedBuild('in-develop', `${branch} is in ${DEVELOP} already; kalfa setup update brings it`);
		if (live.commit === commit) return;
		bring(on, live, commit, branch);
	});
	if (!ran) throw new RefusedBuild('busy', 'another build is being made at this moment; try again when it is over');
}

/** Makes the version before the live one again. The commit that it leaves does not come back by itself. */
export function goBack({ env, root, tell }: Builder): void {
	if (!runsFromVersions(env, root)) throw new RefusedBuild('no-before', `kalfa runs from ${root} here, not from its folder of versions`);
	changeBuilds(env, (state, keep) => {
		const live = liveBuild(env);
		const before = live && buildBefore(env, state.fallen);
		if (!live || !before) throw new RefusedBuild('no-before', 'there is no version before the live one');
		if (live.commit) addFall(state, { commit: live.commit, ...(live.branch !== undefined && { branch: live.branch }), at: now(), step: 'back', reason: 'taken back by hand' });
		delete state.standing;
		if (state.newest && live.commit === state.newest) state.standing = { live: before.name, state: 'held' };
		if (state.newest && before.commit === state.newest) state.standing = { live: before.name, state: 'newest' };
		state.switching = true;
		keep();
		const { changes, failed } = switchTo(env, before.dir);
		if (failed) tell(`kalfa setup install of the version before failed: ${failed}`);
		noteLive(env, state, changes);
	});
}

export interface Standing {
	state: 'newest' | 'held' | 'trying' | 'waiting' | 'offline' | 'blocked';
	pause?: Pause;
}

/** How the live build stands to develop, from what is noted here. */
export function standingOf({ pause: stopped, standing }: BuildsState, live: Build | undefined): Standing {
	if (stopped) return { state: stopped.state, pause: stopped };
	if (live?.branch !== undefined) return { state: 'trying' };
	if (live && standing?.live === live.name) return { state: standing.state };
	return { state: 'waiting', pause: { state: 'waiting', reason: 'nobody has looked for the newest develop since this build went live' } };
}
