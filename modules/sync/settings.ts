// The sync Module's settings, `settings.sync`, and whether this machine syncs.
// They are read from the machine settings alone: `kalfa.yaml` is in a
// repository, and none of those may say where this machine's memory goes (ADR
// 0004). `kalfa sync init` writes them and turns the Module on.
import { KalfaError } from '../../src/core/errors.ts';
import { currentNames } from '../../src/core/module-names.ts';
import { ownSettings } from '../../src/core/own-settings.ts';
import { loadSettings, type Settings, settingsPath } from '../../src/core/settings.ts';
import { parseRemote, type Remote } from './remote.ts';

export const SYNC_MODULE = 'sync';

/** As `module.yaml` describes them. */
interface SyncSettings {
	remote?: string;
	key?: string;
	'idle-minutes': number;
}

/** Where a machine's Shared home goes and what opens it. */
export interface SyncTarget {
	remote: Remote;
	key?: string;
	/** How long nothing happens here before the sync runs once more; none when it does not. */
	idleMs?: number;
}

/** The target in the settings, whether the Module is on or not. */
export function configuredTarget(env: NodeJS.ProcessEnv, settings: Settings = loadSettings(env)): SyncTarget | undefined {
	if (settings.settings?.[SYNC_MODULE] === undefined) return undefined;
	const { remote, key, 'idle-minutes': idle } = ownSettings<SyncSettings>(SYNC_MODULE, { project: undefined, machine: settings }, env);
	if (remote === undefined) throw new KalfaError(`${settingsPath(env)}: settings.${SYNC_MODULE} names no remote; kalfa sync init sets it`);
	return { remote: parseRemote(remote), key, ...(idle && { idleMs: idle * 60_000 }) };
}

/** Whether `kalfa sync init` made the sync list and the Module's own settings. It does not check these. */
export const isSetUp = (settings: Settings): boolean => settings['sync-list'] !== undefined && settings.settings?.[SYNC_MODULE] !== undefined;

/** Whether the list of the machine names the Module; a `kalfa.yaml` with it makes no machine sync, and kalfa never turns it on by itself. */
const isOnHere = (settings: Settings): boolean => currentNames(settings.modules ?? []).includes(SYNC_MODULE);

/** Whether a machine syncs: the Module is on for the machine and set up. */
export const isSyncOn = (settings: Settings): boolean => isOnHere(settings) && isSetUp(settings);

/** The target of a machine that syncs: the Module is on for the machine and has a remote. */
export function syncTarget(env: NodeJS.ProcessEnv): SyncTarget | undefined {
	const settings = loadSettings(env);
	return isOnHere(settings) ? configuredTarget(env, settings) : undefined;
}
