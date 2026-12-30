// How the sync of this machine stands, as another program reads it (ADR 0004,
// src/cli/json.ts): from this machine's own files alone, so it is quick and right
// without a network too. What a person has to do comes before all else: a machine
// that is offline as well is still blocked.
import { statSync } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';
import type { SyncBlockJson, SyncStateJson } from './json.ts';
import { KalfaError } from '../../src/core/errors.ts';
import { GitCutOff } from '../../src/core/git-limit.ts';
import { tryFileLock } from '../../src/core/memory/home-lock.ts';
import { twoHomes } from '../../src/core/memory/homes.ts';
import { settingsPath } from '../../src/core/settings.ts';
import { branchBlock, reasonLine, stateHere, stopBlock } from './block-here.ts';
import { codeHeld } from './code-words.ts';
import { commitOf, homeGit } from './home-git.ts';
import { oldKalfaOn } from './machines.ts';
import { syncTarget } from './settings.ts';
import { NO_HOME, waitingCommits } from './sync.ts';
import { type Counted, lockPath, machineLockPath, noteCounted, readCounted, readOwnRef, readStop } from './sync-folder.ts';
import type { Block, Passing } from './trouble.ts';

/** A block that no sync could note, since its place is not known or not there: it began when the settings became what they are. */
function ofSettings(env: NodeJS.ProcessEnv, reason: string): Block {
	const changed = statSync(settingsPath(env), { throwIfNoEntry: false })?.mtime ?? new Date();
	return { kind: 'settings', reason, since: changed.toISOString() };
}

function isAtWork(home: string): boolean {
	return [lockPath(home), machineLockPath(home)].some((path) => {
		const lock = tryFileLock(path);
		lock?.release();
		return !lock;
	});
}

const blockJson = ({ kind, reason, wayOut, files, since }: Block): SyncBlockJson => ({ kind, reason: reasonLine(reason), 'way-out': wayOut, since, files });

/** The answer of `ask`; none when it has no time for git. */
export const orInTime = <T>(ask: () => T): T | undefined => {
	try {
		return ask();
	} catch (error) {
		if (error instanceof GitCutOff) return undefined;
		throw error;
	}
};

/** What only git can say. Without the time for git it is what the last document counted, and the reason says that the time was over. */
function countedHere(env: NodeJS.ProcessEnv, home: string): Counted {
	const before = readCounted(home);
	const now = orInTime(() => ({ waiting: waitingCommits(home), oldKalfaOn: oldKalfaOn(env, home) }));
	if (!now) return before ?? { waiting: 0, oldKalfaOn: [] };
	if (!isDeepStrictEqual(before, now)) noteCounted(home, now);
	return now;
}

/** How the sync stands. `isBusy`: the caller knows that another process is at one. */
export function syncState(env: NodeJS.ProcessEnv, isBusy = false): SyncStateJson {
	const blockedBySettings = (reason: string): SyncStateJson => ({ syncs: true, state: 'blocked', block: blockJson(ofSettings(env, reason)), busy: false, waiting: 0, 'code-held': [], 'old-kalfa-on': [] });
	let home: string | undefined;
	try {
		home = syncTarget(env) && twoHomes(env)?.shared;
	} catch (error) {
		if (!(error instanceof KalfaError)) throw error;
		return blockedBySettings(error.message);
	}
	if (!home) return { syncs: false };
	const shared = home;
	if (orInTime(() => commitOf(homeGit(shared), 'HEAD') === undefined)) return blockedBySettings(NO_HOME);

	const state = stateHere(home);
	const { tried, taken, synced } = state;
	const stop = readStop(home);
	const own = readOwnRef(home);
	const busy = isBusy || isAtWork(home);
	const { waiting, oldKalfaOn } = countedHere(env, home);
	const block = stop ? stopBlock(stop) : (branchBlock(state) ?? own?.block);
	const passing = state.passing ?? own?.passing;
	// One that was stopped half-way left no reason; one at work has not come to its end yet.
	const isCutOff = !busy && (!synced || (tried !== undefined && tried > synced));
	return {
		syncs: true,
		...(block ? { state: 'blocked', block: blockJson(block) } : standing(passing, waiting > 0 || isCutOff)),
		busy,
		synced,
		tried,
		taken,
		waiting,
		'code-held': codeHeld(env),
		'old-kalfa-on': oldKalfaOn,
	};
}

const standing = (passing: Passing | undefined, isWaiting: boolean): Pick<SyncStateJson, 'state' | 'reason'> =>
	passing ? { state: passing.kind === 'offline' ? 'offline' : 'waiting', reason: reasonLine(passing.reason) } : { state: isWaiting ? 'waiting' : 'in-step' };
