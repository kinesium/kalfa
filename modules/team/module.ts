// What the team Module does (ADR 0009): it lets a machine work for the people
// that its owner opened it to, and has `kalfa team`.
import type { KalfaModule } from '../../src/cli/module-commands.ts';
import { refuseOwners, sessionStart, taskClose } from './handlers.ts';

export default {
	on: { 'session.start': sessionStart, 'task.close': taskClose, 'command.before': refuseOwners },
	commands: async ({ adapters, registry }) => {
		const [{ errandCommands }, { openCommands, openDeps }, { watchCommand }, { gitHub }] = await Promise.all([import('./command.ts'), import('./open-commands.ts'), import('./watch-command.ts'), import('./github.ts')]);
		const own = errandCommands(gitHub);
		return { commands: [...own, ...openCommands(openDeps(registry, gitHub)), watchCommand(adapters, gitHub)] };
	},
} satisfies KalfaModule;
