// The settings of the Module `team`, `settings.team`: the repository of the
// errands and whom this machine is open to. They are read from the machine
// settings alone, since neither a repository nor a teammate may say what this
// machine does (ADR 0009). `kalfa team join`, `open`, `close` and `leave` write
// them, which an agent's shell is refused.
import type { Document } from 'yaml';
import { KalfaError } from '../../src/core/errors.ts';
import { currentNames } from '../../src/core/module-names.ts';
import { ownSettings } from '../../src/core/own-settings.ts';
import { editSettings } from '../../src/core/settings-edit.ts';
import { loadSettings, type Settings } from '../../src/core/settings.ts';

export const TEAM_MODULE = 'team';

/** Whom a machine works for, and how. */
export interface Terms {
	/** Whose errands it takes, besides those of its owner. */
	to: string[];
	projects: string[];
	'at-most': number;
	harness?: string;
	env?: Record<string, string>;
	'own-login': boolean;
	shut?: string[];
	walls: boolean;
}

export interface TeamSettings {
	repository: string;
	folder?: string;
	host?: string;
	open: boolean;
	terms?: Terms;
}

/** Whether the Module is on for the machine; a `kalfa.yaml` with it opens none. */
const isOnHere = (settings: Settings): boolean => currentNames(settings.modules ?? []).includes(TEAM_MODULE);

/** The settings of a machine that joined a team; none before that, or with the Module off. */
export function teamSettings(env: NodeJS.ProcessEnv, settings: Settings = loadSettings(env)): TeamSettings | undefined {
	if (!isOnHere(settings) || settings.settings?.[TEAM_MODULE] === undefined) return undefined;
	const own = ownSettings<Partial<TeamSettings>>(TEAM_MODULE, { project: undefined, machine: settings }, env);
	return own.repository === undefined ? undefined : (own as TeamSettings);
}

export function requireTeam(env: NodeJS.ProcessEnv): TeamSettings {
	const team = teamSettings(env);
	if (!team) throw new KalfaError('this machine is in no team: kalfa team join <owner/repository>, with a private repository that you share');
	return team;
}

/** The terms on which the machine takes errands now; none while it is closed. */
export const openTerms = ({ open, terms }: TeamSettings): Terms | undefined => (open ? terms : undefined);

/** Writes the settings that `change` has into a document of the machine settings. */
export function writeTeam(settings: Document, change: Partial<TeamSettings>): void {
	for (const [key, value] of Object.entries(change)) settings.setIn(['settings', TEAM_MODULE, key], settings.createNode(value));
}

export const setTeam = (env: NodeJS.ProcessEnv, change: Partial<TeamSettings>): void => void editSettings(env, (settings) => writeTeam(settings, change));
