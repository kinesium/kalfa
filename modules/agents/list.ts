// `kalfa agents list`: the Agents of the registry (ADR 0005), for the user and
// for programs such as booster. This command reads and
// checks the registry; kalfa agents add, change and remove change it (modules/agents/registry.ts).
import { type Agent, placementProblems, readRegistries, registryPath, registryProblems, sessionAgentLine } from '../../src/core/agents.ts';
import { sessionContext } from '../../src/core/memory/session-layers.ts';
import { REPLIES } from '../../src/core/planner/reply.ts';
import { loadProject } from '../../src/core/project.ts';
import { WORK_MODES } from '../../src/core/work-mode.ts';
import { type Command, parseCommandArgs } from '../../src/cli/command.ts';
import { agentJson } from './json.ts';
import { jsonOption, printJson } from '../../src/cli/json.ts';
import { type Item, printList } from '../../src/cli/output.ts';

const agentItem = ({ name, store, systems, autonomous }: Agent): Item => ({
	id: name,
	text: store ?? 'no store yet',
	more: [...(systems.length ? [['systems', systems.join(', ')] as const] : []), ...(autonomous ? [['autonomous', 'open: its Notes can be marked for work with no question to you'] as const] : [])],
});

/** It runs with the Module agents off too: the memory layers and the session start read the registry there, and booster asks for it. */
export const listAgents: Command = {
	name: 'list',
	audience: 'person',
	summary: 'The Agents, what each owns, and the one of this session',
	usage: '[--json]',
	old: [{ name: 'agent list' }],
	runsOff: true,
	async run(args, io) {
		const { values } = parseCommandArgs(args, jsonOption);
		const { place, agent, notes } = sessionContext(io.env, loadProject(io.cwd));
		const agents = readRegistries(place.reads);
		const problems = [...registryProblems(agents), ...placementProblems(io.env, place, agents)];
		if (values.json) {
			printJson(io, { registry: registryPath(place.home), agents: agents.map(agentJson), replies: REPLIES, starts: WORK_MODES, problems });
			return 0;
		}
		printList(io, {
			title: ['Agents', agents.length ? `${agents.length}` : 'none here'],
			groups: [{ items: agents.map(agentItem) }],
			after: [...(agents.length ? [] : ['Add one for a repository: kalfa agents add <folder>']), ...(agent ? [`This session: ${sessionAgentLine(agent)}`] : [])],
		});
		for (const problem of [...problems, ...notes]) io.err(`kalfa: ${problem}`);
		return 0;
	},
};
