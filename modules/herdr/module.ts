// What the herdr Module does: the labels of Herdr's panes and workspaces
// (handlers.ts), `kalfa herdr`, and the Herdr plugin with its key binding.
import type { KalfaModule } from '../../src/cli/module-commands.ts';
import { machineStepOf } from '../../src/core/machine-step.ts';
import { herdrHandlers } from './handlers.ts';
import { keyBindingStep } from './key-binding.ts';
import { herdrCli } from './launcher.ts';
import { herdrPluginStep } from './plugin.ts';

export default {
	on: herdrHandlers(herdrCli),
	commands: async ({ adapters, homeSyncOf }) => (await import('./command.ts')).herdrBranch(adapters, { homeSyncOf }),
	machine: machineStepOf(herdrPluginStep(), keyBindingStep()),
} satisfies KalfaModule;
