// `kalfa planner recap`: where the work of this repository stood, from the Plans, the
// Task Records, the Checkpoints and git. `/where-was-i` reads it; a session
// start after some idle days shows it unasked.
import { hasNamedTask, ownTaskId } from '../../../src/core/own-task.ts';
import { recapView } from '../../../src/core/recap.ts';
import { type Command, parseCommandArgs } from '../../../src/cli/command.ts';
import { requireProject } from '../../../src/cli/project.ts';

export const recapCommand: Command = {
	name: 'recap',
	audience: 'person',
	summary: 'Where the work stood, and why it went that way',
	usage: '[--task <id>]',
	old: [{ name: 'recap' }],
	async run(args, io) {
		const { values } = parseCommandArgs(args, { task: { type: 'string' } });
		const project = requireProject(io);
		const task = values.task ?? (hasNamedTask(io.env) ? ownTaskId(project.root, io.env) : undefined);
		io.out(recapView(project.root, project.file?.plans ?? [], io.env, { task }));
		return 0;
	},
};
