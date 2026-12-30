// What the sync Module does (ADR 0004): what a turn, a Section or a Task wrote
// goes out in the background, with the unfinished code of the checkout it was
// in; the session report says how the sync stands; and `kalfa sync`. The sync of
// a session start is no handler, since it has to run before any Module reads the
// Shared home (`homeSyncOf`).
import { adapters } from '../../src/adapters/index.ts';
import type { KalfaModule } from '../../src/cli/module-commands.ts';
import type { Handler } from '../../src/core/modules.ts';
import { followWrite, startApart } from './apart.ts';
import { syncParts } from './report-parts.ts';
import { isSyncOn } from './settings.ts';

const send: Handler = (event, { env, project, machine }) => {
	if (!event.subagent && isSyncOn(machine)) startApart(env, 'now', project?.root);
	return undefined;
};

export default {
	on: { 'turn.end': send, 'section.close': send, 'task.close': send },
	report: (_event, context) => syncParts(context),
	homeSyncOf: async (env, settings) => (isSyncOn(settings) ? (await import('./view.ts')).homeSync(env, [...adapters.values()]) : undefined),
	followWrite,
	commands: async (kalfa) => (await import('./branch.ts')).syncBranch(kalfa.adapters),
} satisfies KalfaModule;
