// An orchestrator session (ADR 0005): it holds one piece of the user's work
// with several parts together, so the main session stays free. `kalfa
// agents orchestrator` starts it from a session the user talks to: a Task in the
// main checkout of the Agent's repository, with that session as its starter,
// and a session there with the Task as its first prompt (named-start.ts). The
// Task has a name of its own and no branch, since an orchestrator changes no
// file. Its parts are the Tasks of the workers it starts (`kalfa agents worker`) and
// the request threads it sends (`kalfa agents request new`): both commands add the part
// to the Task Record (leads.ts). It lives on the results and the answers, so they come
// as plain prompts. The close of its Task reports and ends the session as a
// worker's does (worker.ts).
import type { Agent } from '../../src/core/agents.ts';
import type { HostSession } from '../../src/core/host-session.ts';
import { type NamedOrder, startNamed } from './named-start.ts';
import { type StartDeps, type Started, starterWords, withHostText, workLines, type WorkSource, type WorkWords } from './start.ts';

/** How an orchestrator works. */
export const ORCHESTRATOR_LINE =
	"Give each part to a worker (kalfa agents worker, this Agent's repository) or to another Agent (kalfa agents request new), and change no file yourself; the orchestrator skill says how. Record each logical Section with kalfa planner section close. Test the whole against the Done when line, then close the Task with kalfa planner task close when it holds or cannot hold.";

/** The source of an orchestrator's work: the session that starts it, or the one beside which its report is to lie. */
type OrchestratorSource = Extract<WorkSource, { starter: HostSession }>;

/** The orchestrator's first prompt. */
export function orchestratorPrompt(agent: string, source: OrchestratorSource, task: string, words: WorkWords = {}): string {
	const { work, report } = source.byHost
		? starterWords(agent, source, words.card, 'the work, with several parts,')
		: { work: `Agent ${agent} gives this session work with several parts, which the user asked for in session ${source.starter.id},`, report: 'The close reports to that session.' };
	return withHostText([`kalfa orchestrator: ${work} as Task ${task}.`, `Read the Task: kalfa planner task show --brief --task ${task}.`, ...workLines(words, 'orchestrator', false), ORCHESTRATOR_LINE, report], words);
}

/** Starts an orchestrator of `agent`. */
export const startOrchestrator = (source: OrchestratorSource, agent: Agent, order: NamedOrder, deps: StartDeps): Started =>
	startNamed(
		{
			role: 'orchestrator',
			source,
			command: 'kalfa agents orchestrator',
			prompt: (task, words) => orchestratorPrompt(agent.name, source, task, words),
			meanwhile: 'Until then this session starts the parts itself, with kalfa agents worker and kalfa agents request new',
		},
		agent,
		order,
		deps,
	);
