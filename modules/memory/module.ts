// What the memory Module does (ADR 0002, ADR 0003): the standing memory in the
// session report, the Root Hubs, the recall and the Cleanup at Task close
// (handlers.ts), and `kalfa memory`.
import type { KalfaModule } from '../../src/cli/module-commands.ts';
import { promptSubmit, sessionStart, taskClose } from './handlers.ts';
import type { MemorySettings } from './settings.ts';
import { standingPart } from './standing-part.ts';

export default {
	on: { 'session.start': sessionStart, 'prompt.submit': promptSubmit, 'task.close': taskClose },
	report: (_event, context) => [standingPart(context)],
	commands: async () => (await import('./command.ts')).memoryBranch,
} satisfies KalfaModule<MemorySettings>;
