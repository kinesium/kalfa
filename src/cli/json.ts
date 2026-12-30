// The JSON that `--json` prints, for other programs: one document on one line,
// with the number of its shape. The shapes are here and in the `json.ts` of each
// Module, because another program's code depends on them: a new field keeps the
// number; a field that goes away or changes its meaning raises it. An absent
// value has no key. Text output is for people and may change at any time.
//
// The number is one for all documents:
// - 2 (2026-12-13): `repositories` left the Agents of `kalfa agents list`; the
//   Store is the one repository of an Agent. No other document changed. A
//   reader of 1 that checks the number, as booster does, refuses every document
//   until it knows 2. With 1 kept, it would read each Agent as the owner of no
//   repository and say nothing.
// - 1: the first shape.
import type { Agent } from '../core/agents.ts';
import type { ModuleSwitch } from '../core/listed-modules.ts';
import type { ModuleEntry } from '../core/module-catalog.ts';
import type { Io } from './io.ts';

export const JSON_SCHEMA = 2;

export const jsonOption = { json: { type: 'boolean' } } as const;

/** Prints one JSON document. */
export function printJson(io: Io, document: Record<string, unknown>): void {
	io.out(JSON.stringify({ schema: JSON_SCHEMA, ...document }));
}

/** A session in its host, as a request thread or a Task Record names it. */
export interface HostSessionJson {
	host: string;
	id: string;
	/** The machine it runs on, whose host alone knows its id; absent in a name from before 2026-12-13, which is this machine's. */
	machine?: string;
}

/**
 * `kalfa setup modules --json`: `{ schema, modules: ModuleJson[], unknown:
 * UnknownModuleJson[], problems: string[] }`; `problems` says `unknown` in words.
 */
export interface ModuleJson {
	name: string;
	/** The absolute path of the Module folder that holds it. */
	folder: string;
	/** How a person sees it in a list, such as `Tasks and notes`; its name where it has none. This and what follows, but for `on` and `default`, is absent when the Module has a problem. */
	title?: string;
	/** What it gives, in one line. */
	summary?: string;
	/** More on it. */
	description?: string;
	/** What turns it on here: `machine` for the machine settings, `default` where nobody chose yet and kalfa recommends it, `project` for the project file, and `required` for a Module that is on and needs it; empty when it is off. */
	on: ModuleSwitch[];
	/** Whether it is on because nobody chose yet. */
	default: boolean;
	/** Whether kalfa recommends it on this machine. */
	recommended?: boolean;
	/** The same with the reason; absent for a Module that gives none. */
	advice?: { recommended: boolean; why: string };
	/** What a person needs before it does anything, such as `a private repository`. */
	first?: string;
	/** The Modules that are turned on with it, and those it works with where they are on. */
	requires?: string[];
	uses?: string[];
	/** Its duties: an environment that has all of them itself never runs it. */
	does?: string[];
	/** Only for a Module that does nothing before a setup of its own, such as sync: whether it was made, and the command that makes it. How well the sync then works is in `kalfa sync machines --json`. */
	setup?: { done: boolean; command: string };
	problem?: string;
}

/** A name in a list of Modules that no Module folder holds. */
export interface UnknownModuleJson {
	name: string;
	/** The machine settings or the project file. */
	by: 'machine' | 'project';
}

export function moduleJson({ name, folder, on, manifest, recommended, isSetUp, problem }: ModuleEntry): ModuleJson {
	const known = manifest && {
		title: manifest.title ?? name,
		summary: manifest.summary,
		description: manifest.about?.trim() ?? manifest.summary,
		recommended,
		...(manifest.why && { advice: { recommended, why: manifest.why } }),
		first: manifest.first,
		requires: manifest.requires,
		uses: manifest.uses,
		does: manifest.does,
		...(manifest.setup && { setup: { done: isSetUp === true, command: manifest.setup } }),
	};
	return { name, folder, on, default: on.includes('default'), ...known, problem };
}

/** `kalfa setup enable --json` and `kalfa setup disable --json`, the same with `--dry-run`. A refusal is a RefusalJson. */
export interface ModuleChangeJson {
	action: 'enable' | 'disable';
	/** Its name of today, also when it was called by an old one. */
	module: string;
	/** Whether the settings differ from what was asked for; false when there was nothing to do. */
	changes: boolean;
	/** Whether the change was written: never with `--dry-run`. */
	written: boolean;
	/** The absolute path of the machine settings. */
	settings: string;
	/** The other Modules that go on or off with it: what it requires, or what requires it. */
	also: string[];
	/** What turns the Module on here after the change, as in ModuleJson; `project` stays, since only the machine settings change. */
	on: ModuleSwitch[];
	/** What a person should know, each in one line. */
	notes: string[];
	/** The command that has to follow the change; absent when nothing changes. */
	next?: string;
}

/**
 * Why a command that changes something did not do it. Each command has reasons
 * of its own, and a new one can come, so a reader shows `message` for one that it
 * does not know. `other` is any without a name.
 */
export type RefusalReason = string;

/** Of a command that changes something, with the exit code 1: `{ schema, action, written: false, refused: RefusalJson }`. Nothing was written; stderr has the message too. A command line that is wrong has no document: it exits 2 with the usage on stderr. */
export interface RefusalJson {
	reason: RefusalReason;
	/** For a person: the cause, and in further lines what to do. */
	message: string;
	/** `live-threads`: the ids of the request threads. */
	threads?: string[];
	/** Of a start from a Note (`kalfa agents worker --note`): the Task that the Note has. */
	task?: string;
}

/**
 * `kalfa setup update --json`, and the same with `try`, `back`, `state` and
 * `follow`: `{ schema, ...BuildsJson }` (docs/contract.md says what each value
 * means). The exit code is 0 whenever the document is printed.
 */
export interface BuildsJson {
	follows: 'dev' | 'release';
	/** Absent on a machine that follows `release`. */
	state?: 'newest' | 'held' | 'trying' | 'waiting' | 'offline' | 'blocked';
	/** With `waiting` and `offline`. */
	reason?: string;
	/** With `blocked`; a kind that a reader does not know is `other`. */
	block?: { kind: 'not-installed' | 'program' | 'settings' | 'other'; reason: string; 'way-out'?: string; since: string };
	live?: LiveBuildJson;
	before?: BuildJson;
	/** The commit of develop at the last look, and when GitHub answered. */
	newest?: string;
	looked?: string;
	/** The last commit that fell, or that a person took back (`back`); it stays until another build goes live. */
	fell?: { commit: string; branch?: string; at: string; step: 'build' | 'empty-home' | 'memory' | 'install' | 'back'; reason: string };
	/** Whether a build is being made or tried now, by any process. */
	busy?: true;
	/** Only of `try` and `back`: `follows-release`, `no-branch`, `in-develop`, `no-before`, `busy` or `other`. */
	refused?: RefusalJson;
}

export interface BuildJson {
	kind: 'dev' | 'try' | 'release';
	/** The number of the release below it. */
	version: string;
	commit?: string;
	branch?: string;
	/** When it last went live. */
	since: string;
	/** The absolute path of its own kalfa. */
	program: string;
}

export interface LiveBuildJson extends BuildJson {
	/** What kalfa setup install changed in each harness when it went live. */
	installed?: { name: string; changes: string[] }[];
}

/** `kalfa setup doctor --json`: `{ schema, version, harnesses: HarnessJson[], watch: string[] }`, where `watch` has the file and the folders whose change changes what the other documents say. The rest of the check is text only; the Modules are in `kalfa setup modules --json`. */
export interface HarnessJson {
	name: string;
	/** The absolute path of its user settings, which kalfa setup install writes. */
	settings: string;
	/** Whether kalfa setup install ran for it and no uninstall since. */
	installed: boolean;
	/** What kalfa setup install would change there now, each in one line; empty when it is up to date. */
	changes: string[];
	/** Why `changes` is not known. */
	problem?: string;
}
