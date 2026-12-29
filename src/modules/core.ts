// The Core's own handlers, which run whatever Modules are on: the refusal of
// the user's commands in an agent's shell (operators-commands.ts).
import type { ModuleDefinition } from '../core/modules.ts';
import { CORE_MODULE } from '../core/modules.ts';
import type { Registry } from '../core/registry.ts';
import { OPERATORS_COMMANDS_FILTER, refuseOperatorsCommands } from './operators-commands.ts';

export const coreModule: ModuleDefinition = {
	name: CORE_MODULE,
	filters: { 'command.before': OPERATORS_COMMANDS_FILTER },
	failClosed: ['command.before'],
	handlers: {
		// kalfa starts at each session start, also with no Module on: the event tables are written again then (src/cli/commands/hook.ts).
		'session.start': () => undefined,
		'command.before': refuseOperatorsCommands,
	},
};

/** The Modules of `registry`, and the Core. */
export const withCore = (registry: Registry): Registry => ({
	get: (name) => (name === CORE_MODULE ? coreModule : registry.get(name)),
	has: (name) => name === CORE_MODULE || registry.has(name),
	keys: () => registry.keys(),
});
