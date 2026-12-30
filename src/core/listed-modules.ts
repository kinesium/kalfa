// Which Modules are on (ADR 0008): those the machine settings list, or where
// nobody chose yet the ones kalfa recommends, then those the project file adds.
// Each brings the Modules it requires, and one stays out where the environment
// has all of its duties itself. Nothing else decides it, so whoever asks gets
// the same answer here: the Dispatcher, the CLI, a build and an install.
//
// A name that is gone turns on what has its work now (module-names.ts), and one
// notice says what to write.
import type { Duty } from './capabilities.ts';
import { KalfaError } from './errors.ts';
import { currentNames, standIn } from './module-names.ts';
import { type ModuleManifest, UnreadableModule } from './module-source.ts';
import type { ModuleDefinition } from './modules.ts';
import { onPath } from './path-lookup.ts';
import { PROJECT_FILE, type Project } from './project.ts';
import { type Registry, registryOf } from './registry.ts';
import { HOST_ENV } from './session-env.ts';
import type { Settings } from './settings.ts';

/** Whether a session host runs the sessions of this machine: one that named itself to this session, or booster on the PATH. */
const hasHost = (env: NodeJS.ProcessEnv): boolean => !!env[HOST_ENV] || onPath(env, 'booster');

/** Whether kalfa recommends the Module on this machine. */
export const isRecommended = ({ recommended = false }: Partial<Pick<ModuleManifest, 'recommended'>>, env: NodeJS.ProcessEnv): boolean => (recommended === 'hosted' ? hasHost(env) : recommended);

/** What a Module says of its place among the others; none where there is no such Module, and what remains of it where it cannot be read. */
function saidBy(registry: Registry, name: string): Partial<Pick<ModuleManifest, 'recommended' | 'requires'>> | undefined {
	try {
		return registry.get(name)?.manifest;
	} catch (error) {
		if (error instanceof UnreadableModule) return { recommended: error.remains.recommended };
		if (error instanceof KalfaError) return undefined;
		throw error;
	}
}

/** The Modules of the machine: its list, or without one those that kalfa recommends. */
export function machineModules(machine: Settings, registry: Registry, env: NodeJS.ProcessEnv): string[] {
	if (machine.modules) return currentNames(machine.modules);
	return [...registry.keys()].filter((name) => {
		const said = saidBy(registry, name);
		return said !== undefined && isRecommended(said, env);
	});
}

/** `names` with every Module that they require, each before the one that requires it. */
export function withRequired(names: readonly string[], registry: Registry): string[] {
	const all = new Set<string>();
	const add = (name: string, above: readonly string[]) => {
		if (all.has(name) || above.includes(name)) return;
		for (const required of saidBy(registry, name)?.requires ?? []) add(required, [...above, name]);
		all.add(name);
	};
	for (const name of names) add(name, []);
	return [...all];
}

/** The Modules of `names` that require `name`, straight or through another one. */
export const requiring = (names: readonly string[], name: string, registry: Registry): string[] => names.filter((each) => each !== name && withRequired([each], registry).includes(name));

/** Where a question about the Modules is asked. */
export interface ModulesHere {
	project: Project | undefined;
	machine: Settings;
	env: NodeJS.ProcessEnv;
	duties?: ReadonlySet<Duty>;
}

/** Whether the environment does itself all that the Module does. */
const isCovered = ({ manifest }: ModuleDefinition, duties: ReadonlySet<Duty> | undefined): boolean => !!duties && !!manifest?.does.length && manifest.does.every((duty) => duties.has(duty));

export interface ActiveModules {
	/** Each once, the ones a Module requires before it. */
	modules: ModuleDefinition[];
	/** Names in a list that no Module folder holds. */
	unknown: string[];
	/** Why a Module that is on is left out. */
	problems: string[];
	/** What stands in for those of them that guard an action: each stops it, since the guard cannot run. */
	guards: ModuleDefinition[];
}

const stopInPlaceOf = (name: string, { message, remains: { guards } }: UnreadableModule): ModuleDefinition => {
	const stop = () => {
		throw new KalfaError(message);
	};
	return { name, handlers: Object.fromEntries(guards.map((event) => [event, stop])), failClosed: guards };
};

/** The Modules that are on here. */
export function activeModules(registry: Registry, { project, machine, env, duties }: ModulesHere): ActiveModules {
	const active: ActiveModules = { modules: [], unknown: [], problems: [], guards: [] };
	for (const name of withRequired([...machineModules(machine, registry, env), ...currentNames(project?.file?.modules ?? [])], registry)) {
		try {
			const module = registry.get(name);
			if (!module) active.unknown.push(name);
			else if (!isCovered(module, duties)) active.modules.push(module);
		} catch (error) {
			if (!(error instanceof KalfaError)) throw error;
			active.problems.push(`the Module ${name} is left out: ${error.message}`);
			if (error instanceof UnreadableModule && error.remains.guards.length) active.guards.push(stopInPlaceOf(name, error));
		}
	}
	return active;
}

/** Whether the Module runs here. */
export const isModuleOn = (name: string, here: ModulesHere, registry: Registry = registryOf(here.env)): boolean => activeModules(registry, here).modules.some((module) => module.name === name);

/** What turns a Module on here: the machine settings, that nobody chose yet and kalfa recommends it (`default`), the project file, or a Module that requires it. */
export type ModuleSwitch = 'machine' | 'default' | 'project' | 'required';

/** What turns the Module `name` on here, also by a name of it that is gone; none where it is off. */
export function moduleSwitches(name: string, { project, machine, env }: ModulesHere, registry: Registry = registryOf(env)): ModuleSwitch[] {
	const [onMachine, inProject] = [machineModules(machine, registry, env), currentNames(project?.file?.modules ?? [])];
	const switches: ModuleSwitch[] = [];
	if (onMachine.includes(name)) switches.push(machine.modules ? 'machine' : 'default');
	if (inProject.includes(name)) switches.push('project');
	if (!switches.length && requiring([...onMachine, ...inProject], name, registry).length) switches.push('required');
	return switches;
}

/** A list of Modules to turn on, with the words for where it stands. */
export interface ModuleList {
	where: string;
	names: readonly string[];
}

export const machineList = (machine: Settings): ModuleList => ({ where: 'modules: of the machine settings', names: machine.modules ?? [] });
export const projectList = (project: Project | undefined): ModuleList => ({ where: `modules: of ${PROJECT_FILE}`, names: project?.file?.modules ?? [] });

/** What to change in the lists, in one line: a name that is gone. */
export function listNotice(lists: readonly ModuleList[]): string | undefined {
	const says = lists.flatMap(({ where, names }) => names.filter((name) => standIn(name) !== name).map((name) => `${where} names ${name}, which is now ${standIn(name)}; write ${standIn(name)} in its place`));
	return says.length ? says.join('. ') : undefined;
}
