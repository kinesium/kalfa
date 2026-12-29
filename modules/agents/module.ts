// What the agents Module does (ADR 0005): it says whose session this is, brings
// the requests and the results of other sessions (handlers.ts), and has
// `kalfa agents`.
import type { KalfaModule } from '../../src/cli/module-commands.ts';
import { agentHostOf } from '../../src/core/agent-host.ts';
import { agentPart } from './agent-part.ts';
import { refuseRelease, sessionStartHandler, taskCloseHandler } from './handlers.ts';
import { promptHandler } from './results.ts';

export default {
	on: {
		'session.start': sessionStartHandler(agentHostOf),
		'prompt.submit': promptHandler(agentHostOf),
		'task.close': taskCloseHandler(agentHostOf),
		'command.before': refuseRelease,
	},
	report: (_event, context) => [agentPart(context)],
	commands: async (kalfa) => (await import('./command.ts')).agentsBranch(kalfa),
} satisfies KalfaModule;
