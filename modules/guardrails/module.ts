// What the guardrails Module does: the shell rule on every shell command
// (shell-rule.ts), and the git hooks folder of the agent (git-hooks.ts), whose
// pre-push hook runs the push check (`kalfa guardrails pre-push`).
import type { KalfaModule } from '../../src/cli/module-commands.ts';
import { prePush } from './command.ts';
import { gitHooksStep } from './git-hooks.ts';
import { hookSkips } from './shell-rule.ts';

export default {
	on: {
		'command.before'({ command }) {
			const reasons = hookSkips(command);
			if (!reasons.length) return undefined;
			return {
				block: `kalfa guardrails refused: ${reasons.join('; ')}. The agent's git runs the push check in its hooks; run the command without this part. A text that only names these words goes in a file (Write tool), not on the command line.`,
			};
		},
	},
	commands: [prePush],
	machine: gitHooksStep(),
} satisfies KalfaModule;
