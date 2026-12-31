// A Module as the core runs it: its handlers per event, what decides whether
// they run, and what it says of itself. registry.ts makes one of its
// `module.yaml` and its `module.ts`; which Modules are on here is
// listed-modules.ts's to say.
import type { z } from 'zod';
import type { EventOf } from '../module.ts';
import type { Capability, Duty } from './capabilities.ts';
import { KalfaError } from './errors.ts';
import type { CoreEvent, CoreEventName, HandlerResult } from './events.ts';
import type { HomeSync, HomeSyncOf } from './home-sync.ts';
import type { MachineStep } from './machine-step.ts';
import type { ModuleManifest } from './module-source.ts';
import type { Project } from './project.ts';
import type { ReportOf } from './report.ts';
import type { RuleLayouts } from './rules/session.ts';
import type { Settings } from './settings.ts';
import type { Role } from './session-env.ts';
import type { UsageSource } from './usage.ts';

/** What the one who raises an event knows of the session. */
export interface DispatchContext {
	project: Project | undefined;
	/** The machine settings. */
	machine: Settings;
	/** The machine settings, or the project file, could not be read, so what stands in them does not hold. */
	unreadable?: boolean;
	env: NodeJS.ProcessEnv;
	/** The Capabilities of the harness that raised the event. */
	capabilities: ReadonlySet<Capability>;
	/** The duties that the environment has itself, so that the Modules for them stay out. */
	duties?: ReadonlySet<Duty>;
	/** The token use of the session, from an Adapter with the `usage` Capability. */
	usage?: UsageSource;
	/** The harness's cap on one hook's context; none for an event a command raises, whose output is no hook's. */
	contextCap?: number;
	/** Where the Adapter writes the layers' rules (`UserFiles.rules`, `ProjectFiles.rules`). */
	rules?: RuleLayouts;
	/** The harness's own folders on this machine, such as the one of its settings and plan drafts. */
	ownFolders?: readonly string[];
	/** The sync of the Shared home on a machine that has one, for a session start (home-sync.ts). */
	homeSync?: () => Promise<HomeSync | undefined>;
}

/** What a Module's handler gets besides the event. */
export interface HandlerContext<Own = unknown> extends DispatchContext {
	/** The Module's own settings, checked, with their defaults. */
	settings: Own;
	/** On an event this Module asked a wake for in this session (`Answer.wake`): the data it left. */
	wake?: Readonly<Record<string, string>>;
}

/** What decides whether a handler runs here: the project and the machine settings, nothing from the event. */
export type GateContext = Pick<DispatchContext, 'project' | 'machine'>;

type Given<T> = Promise<T | undefined> | T | undefined;

export type Handler = (event: CoreEvent, context: HandlerContext) => Given<HandlerResult>;

/** The handlers of a Module by event, each with the event it handles. */
export type Handlers<Own> = { readonly [Name in CoreEventName]?: (event: EventOf<Name>, context: HandlerContext<Own>) => Given<HandlerResult> };

/** What the `module.ts` of a Module of kalfa exports: that of a Module written elsewhere (src/module.ts), with what only kalfa's own need. */
export interface ModuleCode<Own = unknown> {
	on?: Handlers<Own>;
	/** Its parts of the session report. */
	report?: ReportOf<Own>;
	machine?: MachineStep;
	/** What brings the Shared home up to date before a session reads it: the Module `sync` alone has it. */
	homeSyncOf?: HomeSyncOf;
	/** What has to follow a command that wrote to a Memory home; `sync` alone has it too. */
	followWrite?: (env: NodeJS.ProcessEnv) => void;
	/** Its commands; the CLI knows what they are (src/cli/module-commands.ts). */
	commands?: unknown;
}

/** One pattern of the calls to stop. */
export interface StopFilter {
	/** A plain text that each of them holds: the shim looks for it first, since a pattern costs bash more. */
	holds: string;
	/** A POSIX extended regex over the raw hook payload. */
	matches: string;
}

export interface ModuleDefinition {
	name: string;
	/** As its `module.yaml` has it; none for the Core. */
	manifest?: ModuleManifest;
	handlers: Partial<Record<CoreEventName, Handler>>;
	report?: ReportOf<unknown>;
	/** Its code, loaded when it is first asked for. */
	code?: () => Promise<ModuleCode>;
	/**
	 * Events whose handler failure stops the action instead of letting it pass
	 * with a notice (a guard that cannot run must not wave a push through).
	 */
	failClosed?: readonly CoreEventName[];
	/**
	 * Per event, a POSIX extended regex over the raw hook payload: the shim
	 * starts Node for this Module only on a match. It must match every payload
	 * the handler acts on, but for a prompt while a result waits for the session,
	 * which starts Node anyway (waiting-results.ts); no filter means every payload.
	 */
	filters?: Partial<Record<CoreEventName, string>>;
	/**
	 * Per event, a filter of its own for the sessions of a role. The shim reads the role from the environment, so an
	 * event with this alone starts no Node in any other session; the handler still checks the role itself.
	 */
	roleFilters?: Partial<Record<CoreEventName, Partial<Record<Role, string>>>>;
	/**
	 * Per event, the calls that may not run when kalfa itself fails: on a match the shim refuses the call unless Node
	 * judged it. They can depend on the settings.
	 */
	stops?: Partial<Record<CoreEventName, (context: GateContext | undefined) => readonly StopFilter[]>>;
	/**
	 * Per event, the context size (tokens) from which the shim also starts Node
	 * for this Module, as the Adapter's context probe measures it. With a
	 * filter, either one is enough.
	 */
	minContext?: Partial<Record<CoreEventName, number>>;
	/**
	 * Events whose handler acts only on a wake (`core/wake.ts`): the shim does
	 * not start Node for them on its own, only when the session's wake marker
	 * exists. Per event `true`, or a gate that says whether it is so here (a
	 * setting can make the handler act on every event).
	 */
	wakeOnly?: Partial<Record<CoreEventName, true | ((context: GateContext) => boolean)>>;
	/**
	 * Per event, whether the handler runs here at all. When it says no, the shim
	 * does not start Node for this Module and the Dispatcher skips the handler,
	 * so a feature that is off costs nothing.
	 */
	when?: Partial<Record<CoreEventName, (context: GateContext) => boolean>>;
	/** The schema of the Module's part of `settings:`. */
	settings?: z.ZodType;
}

const settingsObject = (value: unknown): Record<string, unknown> => (value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {});

/**
 * The Module's settings, checked against its schema (defaults filled in): the
 * machine settings' part, then `kalfa.yaml`'s part over it, key by key.
 */
export function moduleSettings<Own>({ name, settings }: Pick<ModuleDefinition, 'name' | 'settings'>, { project, machine }: GateContext): Own {
	const merged = { ...settingsObject(machine.settings?.[name]), ...settingsObject(project?.file?.settings[name]) };
	if (!settings) return merged as Own;
	const result = settings.safeParse(merged);
	if (!result.success) throw new KalfaError(`settings.${name} (kalfa.yaml or the machine settings): ${result.error.issues.map((i) => `${i.path.join('.') || '(top)'}: ${i.message}`).join('; ')}`);
	return result.data as Own;
}

/**
 * The Module has a handler for the event that runs here. A gate that fails
 * (a broken setting) counts as yes, so the handler runs and reports the error.
 */
export function handlesEvent(module: ModuleDefinition, name: CoreEventName, context: GateContext | undefined): boolean {
	if (!module.handlers[name] && !(name === 'session.start' && module.report)) return false;
	const gate = module.when?.[name];
	if (!gate || !context) return true;
	try {
		return gate(context);
	} catch {
		return true;
	}
}

/**
 * The Module's handler for the event acts only on a wake here. A gate with no
 * context, or one that fails (a broken setting), counts as no, so the shim
 * starts Node and the handler reports the error.
 */
export function isWakeOnly(module: ModuleDefinition, name: CoreEventName, context: GateContext | undefined): boolean {
	const entry = module.wakeOnly?.[name];
	if (entry === undefined || entry === true) return entry === true;
	if (!context) return false;
	try {
		return entry(context);
	} catch {
		return false;
	}
}

/** Whether the event reaches the Module only for the calls that it stops. */
export const isForStopsAlone = ({ filters, roleFilters, minContext, stops }: ModuleDefinition, name: CoreEventName): boolean => stops?.[name] !== undefined && filters?.[name] === undefined && roleFilters?.[name] === undefined && minContext?.[name] === undefined;

/** Whether the event reaches the Module only in sessions of some roles, and `role` is none of them. */
export function isForOtherRoles({ filters, roleFilters, minContext }: ModuleDefinition, name: CoreEventName, role?: string): boolean {
	const byRole = roleFilters?.[name];
	return byRole !== undefined && filters?.[name] === undefined && minContext?.[name] === undefined && byRole[role as Role] === undefined;
}

/** The name under which the Core's own handlers run, before those of every Module. */
export const CORE_MODULE = 'core';
