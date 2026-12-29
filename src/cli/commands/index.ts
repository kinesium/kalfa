// What a command line can reach: `setup`, and the branch of every Module that
// this machine knows (src/cli/module-commands.ts).
import { adapters } from '../../adapters/index.ts';
import { moduleDirs } from '../../core/module-dirs.ts';
import { registryOf } from '../../core/registry.ts';
import { withCore } from '../../modules/core.ts';
import type { ModuleCommands } from '../command.ts';
import { type Kalfa, type LazyBranch, lazyBranches, treeFor } from '../module-commands.ts';
import type { CommandTree } from '../tree.ts';
import { setupCommands } from './setup.ts';

/** What kalfa is on the machine of `env`. */
export function kalfaOf(env: NodeJS.ProcessEnv): Kalfa {
	const registry = registryOf(env);
	return {
		adapters,
		registry: withCore(registry),
		moduleDirs,
		homeSyncOf: async (on, settings) => (registry.has('sync') ? (await registry.get('sync')!.code!()).homeSyncOf?.(on, settings) : undefined),
	};
}

export interface Commands {
	setup: ModuleCommands;
	branches: LazyBranch[];
	/** The tree with the branch of the word `first` alone where that is a Module, else the whole one. */
	tree(first?: string): Promise<CommandTree>;
}

export function commandsOf(env: NodeJS.ProcessEnv): Commands {
	const kalfa = kalfaOf(env);
	const [setup, branches] = [setupCommands(kalfa), lazyBranches(kalfa)];
	return { setup, branches, tree: (first) => treeFor(first, setup, branches) };
}
