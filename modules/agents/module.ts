// What the agents Module does (ADR 0005): it says whose session this is, brings
// the requests and the results of other sessions (handlers.ts), keeps a main
// session free of work (main-guard.ts), has a part ask its owner and not the user
// (owner.ts), and has `kalfa agents`.
import type { KalfaModule } from '../../src/cli/module-commands.ts';
import { agentHostOf, hostWithin } from '../../src/core/agent-host.ts';
import { agentPart } from './agent-part.ts';
import { refuseRelease, sessionStartHandler, taskCloseHandler } from './handlers.ts';
import { guardCommand, guardFile } from './main-guard.ts';
import { START_HOST_MS } from './other-mains.ts';
import { refuseQuestion } from './owner.ts';
import { promptHandler } from './results.ts';

export default {
	on: {
		'session.start': sessionStartHandler(hostWithin(START_HOST_MS)),
		'prompt.submit': promptHandler(agentHostOf),
		'task.close': taskCloseHandler(agentHostOf),
		'command.before': (event, context) => refuseRelease(event) ?? guardCommand(agentHostOf)(event, context),
		'file.before': guardFile(agentHostOf),
		'question.before': refuseQuestion(),
	},
	report: (_event, context) => [agentPart(context)],
	commands: async (kalfa) => (await import('./command.ts')).agentsBranch(kalfa),
} satisfies KalfaModule;
