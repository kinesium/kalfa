// The Modules that kalfa knows on this machine, by name. One is read from its
// folder when it is first asked for, and its code is loaded when one of its
// events or commands comes, so that a hook pays only for what runs in it.
//
// The code of a Module is its `module.ts`, or `module.mjs` or `module.js` where
// the Node of the machine cannot read TypeScript. In the built kalfa that of its
// own Modules is part of the bundle (own-code.ts).
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { z } from 'zod';
import type { EventConditions } from './module-source.ts';
import { loadModuleSource, moduleFolders, type ModuleManifest, type ModuleSource, unreadableModule } from './module-source.ts';
import { moduleDirsOrOwn } from './module-dirs.ts';
import { KalfaError } from './errors.ts';
import type { CoreEventName } from './events.ts';
import { type GateContext, type Handler, type ModuleCode, type ModuleDefinition, moduleSettings } from './modules.ts';
import { ownCode } from './own-code.ts';
import { modulesRoot } from './package-root.ts';

/** The Modules by name. A name whose Module cannot be read throws an UnreadableModule. */
export interface Registry {
	get(name: string): ModuleDefinition | undefined;
	has(name: string): boolean;
	keys(): Iterable<string>;
}

/** The files that can hold a Module's code, the first one there counts. */
export const CODE_FILES = ['module.ts', 'module.mjs', 'module.js'] as const;

/** Where the code of a Module is, and what loads it. */
interface CodePlace {
	/** The file, or for the code in the bundle the Module's folder. */
	where: string;
	load: () => Promise<{ default?: unknown }>;
}

/** The code of the Module in the folder `dir`; none for one that has only skills, rules and approvals. A folder that stands in for the package's own (KALFA_MODULES_DIR) has the same code. */
export function codeOf(name: string, dir: string): CodePlace | undefined {
	const own = [modulesRoot({}), modulesRoot()].includes(dirname(dir)) ? ownCode[name] : undefined;
	if (own) return { where: dir, load: own };
	const file = CODE_FILES.map((each) => join(dir, each)).find((path) => existsSync(path));
	return file === undefined ? undefined : { where: file, load: () => import(pathToFileURL(file).href) as Promise<{ default?: unknown }> };
}

/** Loads the code of a Module; refused when it exports no Module. */
export async function loadCode({ where, load }: CodePlace): Promise<ModuleCode> {
	let loaded: { default?: unknown };
	try {
		loaded = await load();
	} catch (error) {
		throw new KalfaError(`its code does not load (${where}): ${(error as Error).message}`);
	}
	if (typeof loaded.default !== 'object' || loaded.default === null) throw new KalfaError(`${where} has no Module as its default export`);
	return loaded.default as ModuleCode;
}

/** The schema of a Module's settings. Its parts are read twice, since a default of a whole object does not have those of its keys. */
export function settingsSchema({ settings }: Pick<ModuleManifest, 'settings'>): z.ZodType {
	const schema = z.fromJSONSchema({ type: 'object', additionalProperties: false, properties: settings } as Parameters<typeof z.fromJSONSchema>[0]);
	return schema.pipe(schema);
}

/** The Module of a folder, as the core runs it. */
export function definitionOf({ name, manifest, dir }: ModuleSource): ModuleDefinition {
	const place = codeOf(name, dir);
	let code: Promise<ModuleCode> | undefined;
	const load = (): Promise<ModuleCode> => (code ??= place ? loadCode(place) : Promise.resolve({}));
	const settings = settingsSchema(manifest);
	const own = (context: GateContext) => moduleSettings<Record<string, unknown>>({ name, settings }, context);

	const events = Object.entries(manifest.events) as [CoreEventName, EventConditions | null][];
	/** What `read` finds in the conditions of each event that has it. */
	const per = <T>(read: (conditions: EventConditions) => T | undefined): Partial<Record<CoreEventName, T>> =>
		Object.fromEntries(events.flatMap(([event, conditions]) => [conditions && read(conditions)].flatMap((value) => (value == null ? [] : [[event, value]]))));
	const handler = (event: CoreEventName): Handler => async (raised, context) => (await load()).on?.[event]?.(raised as never, context);
	const reports = place !== undefined && Object.hasOwn(manifest.events, 'session.start');

	return {
		name,
		manifest,
		code: load,
		handlers: Object.fromEntries(events.map(([event]) => [event, handler(event)])),
		...(reports && { report: async (event, context) => (await load()).report?.(event, context) ?? [] }),
		failClosed: events.filter(([, conditions]) => conditions?.['on-failure'] === 'block').map(([event]) => event),
		filters: per((conditions) => conditions.matches),
		roleFilters: per((conditions) => conditions['in-role']),
		minContext: per((conditions) => conditions['from-tokens']),
		wakeOnly: per((conditions) => {
			const wake = conditions['on-wake'];
			return typeof wake === 'object' ? (context: GateContext) => !wake['or-with'].some((setting) => own(context)[setting]) : wake;
		}),
		when: per((conditions) => (conditions['once-set-up'] ? ({ machine }: GateContext) => machine.settings?.[name] !== undefined : undefined)),
		settings,
	};
}

/** The Modules of the folders `dirs`. */
export class FolderModules implements Registry {
	readonly #dirs: readonly string[];
	readonly #read = new Map<string, ModuleDefinition>();
	#names?: ReadonlySet<string>;

	constructor(dirs: readonly string[]) {
		this.#dirs = dirs;
	}

	#folders(): ReadonlySet<string> {
		return (this.#names ??= new Set(moduleFolders(this.#dirs)));
	}

	has(name: string): boolean {
		return this.#folders().has(name);
	}

	keys(): Iterable<string> {
		return this.#folders();
	}

	get(name: string): ModuleDefinition | undefined {
		if (!this.has(name)) return undefined;
		const known = this.#read.get(name) ?? this.#load(name);
		this.#read.set(name, known);
		return known;
	}

	#load(name: string): ModuleDefinition {
		try {
			return definitionOf(loadModuleSource(this.#dirs, name));
		} catch (error) {
			throw unreadableModule(this.#dirs, name, (error as Error).message);
		}
	}
}

const registries = new Map<string, FolderModules>();

/** The Modules of this machine: those of the package, and of the folders that the machine settings name. */
export function registryOf(env: NodeJS.ProcessEnv): Registry {
	const dirs = moduleDirsOrOwn(env);
	const key = dirs.join('\n');
	const known = registries.get(key) ?? new FolderModules(dirs);
	registries.set(key, known);
	return known;
}
