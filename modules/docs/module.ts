// What the docs Module does: the Definition of Done gate before a pull request
// is opened (pull-request.ts), and the note at a Task's close that its Log is due.
import type { KalfaModule } from '../../src/cli/module-commands.ts';
import { ownSettings } from '../../src/core/own-settings.ts';
import { docsCommands } from './command.ts';
import { type DocsSettings, gatePullRequest } from './pull-request.ts';

export default {
	on: {
		'command.before': (event, { project, machine, env }) => gatePullRequest(event, project, (target) => ownSettings('docs', { project: target, machine }, env)),
		'task.close': ({ task }, { settings: { logs } }) => ({
			context: `The docs Module: Task ${task} needs a Log before its PR, a file under ${logs.join(', ')}. Draft it from the Task Record with \`kalfa docs draft --task ${task} --out <dir>\`, edit it, and commit it. When a later reader needs nothing from this work, put \`Docs: none — <reason>\` in the PR body instead.`,
		}),
	},
	commands: docsCommands(),
} satisfies KalfaModule<DocsSettings>;
