// What the meter Module does: the context meter, the idle guard and the Reset
// of Auto mode (handlers.ts), and `kalfa meter`.
import type { KalfaModule } from '../../src/cli/module-commands.ts';
import { meterHandlers, type MeterSettings } from './handlers.ts';
import { spawnWaiter } from './reset.ts';

export default {
	on: meterHandlers({ spawn: spawnWaiter, now: () => Date.now() }),
	commands: async ({ adapters }) => (await import('./command.ts')).meterBranch(adapters),
} satisfies KalfaModule<MeterSettings>;
