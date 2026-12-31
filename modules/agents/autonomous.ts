// What a session is told whose Task is autonomous (ADR 0005): in its first
// prompt, and again at each of its starts, since a /clear or a compaction takes
// the prompt away. The skills and the rules are written for guided work, where a
// choice of the user's is asked in the session. So the text names the words
// of them that do not hold here, by what they say, since a rule can have another
// name in each home.
import type { TaskRole } from '../../src/core/agents.ts';
import { STOP_REASONS, type WorkMode } from '../../src/core/work-mode.ts';

const HOW =
	'This Task is autonomous: the user gave their yes to it beforehand and reads only its end. Ask them nothing, neither with a question tool nor at the end of a turn, also where another text says to ask or to wait for a yes. Where a choice is open, take your own recommendation and write it down as a decision with its alternative. Repair only what the Task asks and what has the same cause; each other thing that you find becomes a Note in the inbox (kalfa planner note add), with no --task: that option names the Task that works on the Note, and yours does not work on what it only finds.';

const ENDS = `On a branch, commit all of the work before the close, since a card that goes on starts from its commits. Close it (kalfa planner task close) with one of three ends: done, when the Done when holds and a change is merged with the checks of the default branch green; --end design, where work of the kind screen, structure or direction stops with its design ready and nothing built; or --end stopped --reason <reason>, only for one of ${STOP_REASONS.join(', ')}: stop before a step that would pay, change infrastructure, install, need a secret or lose data, and where the goal is not clear or the work was tried and cannot be done. The close is the debrief that the user reads: Done says what changed, Decisions is a list of "- <decision> Alternative: <other>" or the word none, Done when has the proof, or behind "not met" what is needed; for a stopped Task that is first what is needed and the question to the user, in one or two sentences, and then the recommendation with its reason, which begins with "I recommend"; See and Undo say how to see it and how to undo it; and Not checked says what nobody checked, or the word none. A done Task names each next step that waits for the user with --next-card <id>, a Note that has a goal, a Done when and a kind.`;

/** What the session that leads an autonomous Task with parts is told of them. */
export const PARTS_AUTONOMOUS = 'Its workers are autonomous too, with no option for it. When one of them stopped or ended at a design, let the other parts go on, and close with that end once nothing else is left. Answer a question of theirs with your own recommendation, and write it down as a decision.';

const SKILLS: Record<TaskRole, string> = {
	worker: 'in the skill worker the part "Talk with the user" and that a step which needs their yes waits for it here',
	orchestrator: 'in the skill orchestrator that what only the user can decide is asked here, and that they are asked before a reply which is theirs',
};

const notHere = (role: TaskRole): string =>
	`These words do not hold for it: ${SKILLS[role]}; in the skill design-by-kind the questions to the user and the wait for their yes, since the Task closes at the design; in the rules, to ask the user about a trade-off or when uncertain, and to write a Note for a next step that waits for their yes: a Task that ends at a design or stopped writes no second Note, since its card is the place for that yes. Every other rule holds, and one that wants a yes before a step is a reason to stop.`;

/** What the session of a Task with this mode is told in its first prompt and at each start, in one line each; nothing for a guided one. `leads`: the Task has parts. */
export const autonomousLines = (mode: WorkMode | undefined, role: TaskRole, leads = role === 'orchestrator'): string[] => (mode ? [HOW, ...(role === 'orchestrator' || leads ? [PARTS_AUTONOMOUS] : []), ENDS, notHere(role)] : []);
