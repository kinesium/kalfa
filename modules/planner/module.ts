// What the planner Module does (ADR 0006): the work in the session report
// (session-report.ts), the continue word (continue.ts), what a summary of the
// session has to keep (compaction.ts), the refusal of what is the user's alone
// (operators-alone.ts), and `kalfa planner`.
import type { KalfaModule } from '../../src/cli/module-commands.ts';
import { compactAfter, compactBefore } from './compaction.ts';
import { continueWord } from './continue.ts';
import { sessionStart, taskListMapping } from './handlers.ts';
import { refuseOperatorsAlone } from './operators-alone.ts';
import { workParts } from './session-report.ts';

export default {
	on: {
		'session.start': sessionStart,
		'prompt.submit': continueWord,
		'command.before': refuseOperatorsAlone,
		'compact.before': compactBefore,
		'compact.after': compactAfter,
		'section.close': taskListMapping,
	},
	report: workParts,
	commands: async (kalfa) => (await import('./commands/index.ts')).plannerBranch(kalfa),
} satisfies KalfaModule;
