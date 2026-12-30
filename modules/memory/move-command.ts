// `kalfa memory move`: the user's answer when the origin of a repository
// changed (src/core/memory/moved-origin.ts). An agent's shell is refused it
// (src/modules/operators-commands.ts).
import { type Command, parseCommandArgs, UsageError } from '../../src/cli/command.ts';
import { jsonOption, printJson } from '../../src/cli/json.ts';
import { plural, say } from '../../src/cli/output.ts';
import { requireProject } from '../../src/cli/project.ts';
import { leaveMemory, moveMemory } from '../../src/core/memory/moved-origin.ts';

export const moveCommand: Command = {
	name: 'move',
	audience: 'person',
	summary: 'Take the memory along when the origin of this repository changed',
	usage: '[<earlier key>] [--leave] [--dry-run] [--json]',
	about: 'kalfa cannot tell a new address from a fork, so it asks at each session start and moves nothing by itself. The records, the rules, the Notes, the Tasks and the Agent of the repository go to its new key. A clone that keeps the old origin does not see them any more.',
	options: [
		['--leave', 'leaves the memory under the earlier key; this repository begins with its own'],
		['--dry-run', 'says what would move, and writes nothing'],
	],
	runsOff: true,
	async run(args, io) {
		const { values, positionals } = parseCommandArgs(args, { ...jsonOption, leave: { type: 'boolean' }, 'dry-run': { type: 'boolean' } }, true);
		const [named, ...more] = positionals;
		if (more.length) throw new UsageError('give one earlier key at most');
		const isTrial = values['dry-run'] === true;
		const { root } = requireProject(io);
		const { from, to, files } = (values.leave ? leaveMemory : moveMemory)(io.env, root, named, isTrial);
		if (values.json) printJson(io, { action: values.leave ? 'leave' : 'move', from, to, files, written: !isTrial });
		else if (values.leave) say(io, `${isTrial ? 'Would leave' : 'Left'} the memory of ${from} where it is (${plural(files, 'file')}); this repository has its own as ${to}`);
		else say(io, `${isTrial ? 'Would move' : 'Moved'} the memory of ${from} to ${to} (${plural(files, 'file')})`);
		return 0;
	},
};
