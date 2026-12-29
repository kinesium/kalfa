// What the rules Module does (ADR 0003): the rules in the session report where
// no file of the harness holds them, and `kalfa rules`. The Rule packs and the
// files of each harness are in src/core/rules, since an install and a build
// write them too.
import type { KalfaModule } from '../../src/cli/module-commands.ts';
import { rulesPart } from './report-part.ts';

export default {
	report: (event, context) => [rulesPart(event, context)],
	commands: async (kalfa) => (await import('./commands.ts')).rulesBranch(kalfa),
} satisfies KalfaModule;
