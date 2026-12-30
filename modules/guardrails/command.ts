// `kalfa guardrails pre-push <remote> [<url>]`: the check the agent's pre-push
// hook runs (git-hooks.ts). It reads the refs on stdin and refuses, with exit
// code 1, a push that writes a protected branch of this repository's settings.
import { type Command, UsageError } from '../../src/cli/command.ts';
import { settingsIn } from '../../src/core/own-settings.ts';
import { protectedRefs } from './pre-push.ts';

interface GuardrailsSettings {
	'protected-branches': string[];
}

/** It runs with the Module off too: the hook is there until the next install, and a refusal here would stop every push. */
export const prePush: Command = {
	name: 'pre-push',
	audience: 'program',
	summary: 'Refuse a push to a protected branch',
	runsOff: true,
	usage: '<remote> [<url>]',
	about: 'The refs come on stdin, as git hands them to the hook.',
	async run(args, io) {
		const [remote] = args;
		if (!remote) throw new UsageError('kalfa guardrails pre-push <remote> [<url>]');
		const reasons = protectedRefs(await io.stdin(), settingsIn<GuardrailsSettings>('guardrails', io)['protected-branches']);
		if (!reasons.length) return 0;
		io.err(`kalfa guardrails refused ${reasons.join('; ')} (remote ${remote}). Push another branch and open a pull request.`);
		return 1;
	},
};
