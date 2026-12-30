// The branches of the tree of commands (ADR 0007, ADR 0008): that of `setup`,
// which is kalfa itself, and one for each Module that kalfa knows here. The
// name and the summary of a branch come from the Module's `module.yaml`, and its
// commands from its code, which is loaded when one of them is called.
import type { Adapter } from '../adapters/adapter.ts';
import type { HomeSyncOf } from '../core/home-sync.ts';
import type { ModuleDirs } from '../core/module-dirs.ts';
import type { ModuleCode } from '../core/modules.ts';
import type { Registry } from '../core/registry.ts';
import type { ModuleCommand } from '../module.ts';
import { type Command, type CommandGroup, commandGroup, type ModuleCommands } from './command.ts';
import type { CommandTree } from './tree.ts';

/** What the CLI gives the commands of a Module. */
export interface Kalfa {
	adapters: ReadonlyMap<string, Adapter>;
	/** The Modules of this machine, with the Core. */
	registry: Registry;
	moduleDirs: ModuleDirs;
	/** The sync of a machine that has one. */
	homeSyncOf: HomeSyncOf;
}

/** The commands of a Module of kalfa. */
export interface ModuleBranch extends Pick<CommandGroup, 'commands' | 'gone' | 'old'> {
	/** Commands that stand without the Module's name, until others take their place. */
	apart?: readonly CommandGroup['commands'][number][];
}

type Branch = ModuleBranch | readonly (Command | ModuleCommand)[];

/** The type of the `module.ts` of kalfa's own Modules; one written elsewhere has that of src/module.ts. */
export interface KalfaModule<Own = unknown> extends ModuleCode<Own> {
	commands?: Branch | ((kalfa: Kalfa) => Branch | Promise<Branch>);
}

/** The branch of a Module: only its name and its summary, until its commands are loaded. */
export interface LazyBranch {
	name: string;
	summary: string;
	load(): Promise<{ branch: ModuleCommands; apart: ModuleBranch['apart'] }>;
}

const isList = (branch: Branch): branch is readonly (Command | ModuleCommand)[] => Array.isArray(branch);

async function loadBranch(name: string, summary: string, code: () => Promise<ModuleCode>, kalfa: Kalfa): ReturnType<LazyBranch['load']> {
	const { commands = [] } = (await code()) as KalfaModule;
	const given = typeof commands === 'function' ? await commands(kalfa) : commands;
	const { apart, ...branch } = isList(given) ? { commands: given as readonly Command[], apart: undefined } : given;
	return { branch: commandGroup({ name, summary, ...branch }), apart };
}

/** The branch of each Module that can be read, in the order of the names; one that cannot be is named by `kalfa setup modules`. */
export function lazyBranches(kalfa: Kalfa): LazyBranch[] {
	return [...kalfa.registry.keys()].flatMap((name) => {
		try {
			const { manifest, code } = kalfa.registry.get(name)!;
			return manifest && code ? [{ name, summary: manifest.summary, load: () => loadBranch(name, manifest.summary, code, kalfa) }] : [];
		} catch {
			return [];
		}
	});
}

/** The tree that a command line needs: with the branch of its first word alone where that is a Module, else the whole one. */
export async function treeFor(first: string | undefined, setup: ModuleCommands, branches: readonly LazyBranch[]): Promise<CommandTree> {
	if (first === setup.name) return { modules: [setup], apart: [] };
	const called = branches.filter(({ name }) => name === first);
	const tried = await Promise.allSettled((called.length ? called : branches).map((branch) => branch.load()));
	// One whose code does not load takes none of the others along; whoever calls it by its name hears why.
	const failed = tried.find((each) => each.status === 'rejected');
	if (called.length && failed) throw failed.reason;
	const loaded = tried.flatMap((each) => (each.status === 'fulfilled' ? [each.value] : []));
	return { modules: called.length ? loaded.map(({ branch }) => branch) : [setup, ...loaded.map(({ branch }) => branch)], apart: loaded.flatMap(({ apart = [] }) => apart) };
}
