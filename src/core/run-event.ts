// One event of a session, from where it is raised to the merged answer of the
// Modules: what is on in the folder of the session, their settings, and what the
// harness can. A harness hook comes here through its Adapter, and a harness that
// speaks the contract through src/contract. Settings that cannot be read are a
// notice, and the event goes on without them.
import { join } from 'node:path';
import type { Capability, Duty } from './capabilities.ts';
import { NEAR_CAP, recordContextSize } from './context-size.ts';
import { dispatch } from './dispatcher.ts';
import { KalfaError } from './errors.ts';
import { contextText, type CoreEvent, type CoreEventName, type DispatchResult } from './events.ts';
import { EVENT_TABLE, isTableFresh, machineEventTablePath, writeEventTable, writeMachineEventTable } from './fast-path.ts';
import type { HomeSyncOf } from './home-sync.ts';
import { rememberFolder } from './known-folders.ts';
import { carryLine } from './line-of-work.ts';
import { activeModules } from './listed-modules.ts';
import { followMovedTasks, originQuestions } from './memory/moved-origin.ts';
import { CORE_MODULE, type DispatchContext } from './modules.ts';
import { PRIVATE_DIR } from './private-dir.ts';
import { loadProject, PROJECT_FILE, type Project, repoRootOf } from './project.ts';
import type { Registry } from './registry.ts';
import type { RuleLayouts } from './rules/session.ts';
import { DEFAULT_SETTINGS, loadSettings, type Settings, settingsPath } from './settings.ts';
import type { UsageSource } from './usage.ts';

/** What raises the event. */
export interface EventSource {
	/** The harness's name. */
	name: string;
	capabilities: ReadonlySet<Capability>;
	/** What it does itself (a harness of the contract). */
	duties?: ReadonlySet<Duty>;
	/** The token use of its sessions. */
	usage?: UsageSource;
	/** The most characters of context it takes at one event. */
	contextCap?: number;
	/** Where its Adapter writes rules; without it the session report is their place. */
	rules?: RuleLayouts;
	/** The harness's own folders on this machine. */
	ownFolders?: readonly string[];
}

export interface EventRun {
	env: NodeJS.ProcessEnv;
	registry: Registry;
	homeSyncOf?: HomeSyncOf;
	/** Whether the event tables of the shim belong to this harness: it raises events through the shim. */
	writesTables?: boolean;
}

/** Runs `load`; a KalfaError becomes a notice and the fallback is used. */
function orNotice<T>(load: () => T, fallback: T, notices: string[]): T {
	try {
		return load();
	} catch (error) {
		if (!(error instanceof KalfaError)) throw error;
		notices.push(`kalfa: ${error.message}`);
		return fallback;
	}
}

/**
 * Rewrites the event tables the shim reads: at session start, and whenever a
 * table is older than a file it is made from (else the shim starts Node on
 * every event until the next session).
 */
function refreshEventTables(force: boolean, context: DispatchContext, registry: Registry, notices: string[]): void {
	const config = settingsPath(context.env);
	const modulesOf = (here: DispatchContext) => {
		const { modules, guards } = activeModules(registry, here);
		return [...(registry.has(CORE_MODULE) ? [registry.get(CORE_MODULE)!] : []), ...modules, ...guards];
	};
	if (force || !isTableFresh(machineEventTablePath(context.env), [config])) {
		const machineOnly = { ...context, project: undefined };
		orNotice(() => writeMachineEventTable(context.env, modulesOf(machineOnly), machineOnly), '', notices);
	}
	const project = context.project;
	if (!project?.file) return;
	const sources = [join(project.root, PROJECT_FILE), config];
	if (force || !isTableFresh(join(project.root, PRIVATE_DIR, EVENT_TABLE), sources)) {
		orNotice(() => writeEventTable(project.root, modulesOf(context), context), '', notices);
	}
}

/** Tells the user what the context lost to the harness's cap, or that it nears it, and records the session start's size for `kalfa setup doctor`. */
function checkContextSize(event: CoreEventName, { name, contextCap: cap }: EventSource, root: string | undefined, result: DispatchResult, env: NodeJS.ProcessEnv): void {
	const chars = contextText(result.context).length;
	const upkeep = 'close finished Tasks and Plans, or run the memory upkeep (kalfa setup doctor)';
	if (result.cut) result.notice.push(`kalfa: the context for ${event} was too long for ${name}. ${result.cut} To have it whole, ${upkeep}`);
	else if (cap !== undefined && chars > cap * NEAR_CAP) result.notice.push(`kalfa: the context for ${event} is ${chars} characters, near the ${name} cap of ${cap}; ${upkeep}`);
	if (event === 'session.start') recordContextSize(env, root, name, { chars, cap, at: new Date().toISOString() });
}

/** Remembers where the project is, and asks about its memory when its origin changed. */
function settle({ root }: Project, env: NodeJS.ProcessEnv): string[] {
	rememberFolder(env, root);
	followMovedTasks(env, root);
	return originQuestions(env, root);
}

/** Runs the event; what was wrong on the way is in the notices. */
export async function runEvent(event: CoreEvent, source: EventSource, { env, registry, homeSyncOf, writesTables = false }: EventRun): Promise<DispatchResult> {
	const notices: string[] = [];
	const root = repoRootOf(event.cwd);
	const project: Project | undefined = orNotice(() => loadProject(event.cwd), root ? { root, file: undefined } : undefined, notices);
	const machine: Settings = orNotice(() => loadSettings(env), DEFAULT_SETTINGS, notices);
	const unreadable = notices.length > 0;
	const { capabilities, duties, usage, contextCap, rules, ownFolders } = source;
	const context: DispatchContext = { project, machine, unreadable, env, capabilities, duties, usage, contextCap, rules, ownFolders, ...(homeSyncOf && { homeSync: () => homeSyncOf(env, machine) }) };

	if (event.name === 'session.start') {
		if (project && !event.subagent) notices.push(...orNotice(() => settle(project, env), [], notices));
		if (event.continues) carryLine(env, event.harness, event.continues);
	}
	const result = await dispatch(event, registry, context);
	result.notice.unshift(...notices);
	if (writesTables) refreshEventTables(event.name === 'session.start', context, registry, result.notice);
	checkContextSize(event.name, source, project?.root, result, env);
	return result;
}
