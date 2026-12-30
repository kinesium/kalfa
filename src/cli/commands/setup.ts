// The branch `setup` (ADR 0007): kalfa itself on this machine and in a
// repository. It is no Module, since it is what turns the Modules on.
import { stableRoot } from '../../core/package-root.ts';
import { commandGroup, type ModuleCommands } from '../command.ts';
import type { Kalfa } from '../module-commands.ts';
import { buildCommand } from './build.ts';
import { checkCommand, eventCommand, resourcesCommand } from './contract.ts';
import { doctorCommand } from './doctor.ts';
import { hookCommand } from './hook.ts';
import { importCommand } from './import.ts';
import { initCommand } from './init.ts';
import { installCommand, uninstallCommand } from './install.ts';
import { linkCommand, unlinkCommand } from './link.ts';
import { modulesCommand } from './module.ts';
import { checkModuleCommand, newModuleCommand } from './module-author.ts';
import { addModulesCommand, removeModulesCommand } from './module-sources.ts';
import { disableCommand, enableCommand } from './module-switch.ts';
import { updateCommands } from './update.ts';

const root = () => stableRoot();

export function setupCommands({ adapters, registry, moduleDirs, homeSyncOf }: Kalfa): ModuleCommands {
	return commandGroup({
		name: 'setup',
		itself: true,
		summary: 'Install kalfa, turn Modules on, check this machine',
		commands: [
			initCommand(adapters, moduleDirs),
			buildCommand(adapters, moduleDirs),
			commandGroup({ name: 'modules', own: modulesCommand(moduleDirs), commands: [newModuleCommand(), checkModuleCommand(moduleDirs), addModulesCommand, removeModulesCommand] }),
			enableCommand(moduleDirs),
			disableCommand(moduleDirs),
			doctorCommand(adapters, moduleDirs, root, homeSyncOf),
			installCommand(adapters, moduleDirs, root),
			uninstallCommand(adapters, moduleDirs),
			updateCommands(adapters),
			linkCommand(root),
			unlinkCommand(root),
			hookCommand(adapters, registry, homeSyncOf),
			eventCommand(registry, homeSyncOf),
			resourcesCommand(registry),
			checkCommand(registry),
			importCommand,
		],
	});
}
