// The Modules this machine can turn on, as a person or a setup screen chooses
// among them: every Module of the Module folders, with what its `module.yaml`
// says and what turns it on here. `kalfa setup modules` shows it.
import { KalfaError } from './errors.ts';
import { isRecommended, listNotice, machineList, type ModulesHere, type ModuleSwitch, moduleSwitches, projectList } from './listed-modules.ts';
import { standIn } from './module-names.ts';
import { holding, loadModuleSource, moduleFolders, type ModuleManifest } from './module-source.ts';
import { PROJECT_FILE } from './project.ts';
import { FolderModules } from './registry.ts';

export interface ModuleEntry {
	name: string;
	/** The Module folder that holds it; the first one when it is in more than one. */
	folder: string;
	/** What turns it on here; empty when it is off. */
	on: ModuleSwitch[];
	/** Its `module.yaml`; absent when the Module has a problem. */
	manifest?: ModuleManifest;
	/** Whether kalfa recommends it on this machine. */
	recommended: boolean;
	/** Whether it is set up; absent for a Module that needs no setup of its own. */
	isSetUp?: boolean;
	/** Why kalfa cannot use the Module: a broken `module.yaml` or skill folder, or the name in two Module folders. */
	problem?: string;
}

/** A Module name that a list turns on and no Module folder holds. */
export interface UnknownModule {
	name: string;
	by: Extract<ModuleSwitch, 'machine' | 'project'>;
}

export interface ModuleCatalog {
	/** Sorted by name. */
	modules: ModuleEntry[];
	unknown: UnknownModule[];
	/** `unknown` in words. */
	problems: string[];
	/** What to change in those lists: a name that is gone. */
	notice?: string;
}

function entryOf(dirs: readonly string[], name: string, on: ModuleSwitch[], { machine, env }: ModulesHere): ModuleEntry {
	const folder = holding(dirs, name)[0]!;
	try {
		const { manifest } = loadModuleSource(dirs, name);
		return { name, folder, on, manifest, recommended: isRecommended(manifest, env), ...(manifest.setup && { isSetUp: machine.settings?.[name] !== undefined }) };
	} catch (error) {
		if (!(error instanceof KalfaError)) throw error;
		return { name, folder, on, recommended: false, problem: error.message };
	}
}

/** Every Module in `dirs`, and the names turned on that none of them holds. */
export function moduleCatalog(dirs: readonly string[], here: ModulesHere): ModuleCatalog {
	const registry = new FolderModules(dirs);
	const names = moduleFolders(dirs);
	const unknownIn = (listed: readonly string[], by: UnknownModule['by']) => listed.filter((name) => !names.includes(standIn(name))).map((name) => ({ name, by }));
	const unknown = [...unknownIn(here.machine.modules ?? [], 'machine'), ...unknownIn(here.project?.file?.modules ?? [], 'project')];
	return {
		modules: names.map((name) => entryOf(dirs, name, moduleSwitches(name, here, registry), here)),
		unknown,
		problems: unknown.map(({ name, by }) => `${by === 'machine' ? 'the machine settings turn on' : `${PROJECT_FILE} turns on`} '${name}', and no Module folder holds it`),
		notice: listNotice([machineList(here.machine), projectList(here.project)]),
	};
}

/** The names of the Modules that are on for the whole machine. */
export const onMachine = ({ modules }: Pick<ModuleCatalog, 'modules'>): string[] => modules.filter(({ on }) => on.includes('machine') || on.includes('default')).map(({ name }) => name);
