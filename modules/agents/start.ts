// What the starts of a worker and of an orchestrator share (ADR 0005): whom the
// work is for, so where the Task's close reports, what a start needs from the
// machine, and the checks that keep that close able to report.
import { type Agent, aRole, type TaskRole } from '../../src/core/agents.ts';
import type { AgentHost } from '../../src/core/agent-host.ts';
import { KalfaError } from '../../src/core/errors.ts';
import type { HomeSyncOf } from '../../src/core/home-sync.ts';
import { Refusal } from '../../src/cli/refusal.ts';
import { type HostSession, sameSession, sessionWords } from '../../src/core/host-session.ts';
import type { Place } from '../../src/core/memory/homes.ts';
import { isModuleOn } from '../../src/core/listed-modules.ts';
import { mainCheckout } from '../../src/core/private-dir.ts';
import { loadProject } from '../../src/core/project.ts';
import { ROLE_ENV } from '../../src/core/session-env.ts';
import type { Settings } from '../../src/core/settings.ts';
import { findTask } from '../../src/core/task-arrival.ts';
import { type After, afterLines, afterOf, type Earlier, earlierLines, earlierOf } from '../../src/core/task-after.ts';
import { type Live, noLive, withPart } from '../../src/core/task-live.ts';
import { type TaskRecord, taskIdOf } from '../../src/core/task-record.ts';
import { changeRecord, checkTaskHome } from '../../src/core/task-store.ts';
import type { WorkKind } from '../../src/core/work-kind.ts';
import type { WorkMode } from '../../src/core/work-mode.ts';
import type { GitRun } from '../../src/core/worktree.ts';
import { autonomousLines } from './autonomous.ts';
import { ownsParts, partLines } from './owner.ts';

export const MODULE = 'agents';

/** The most of the session host's text that goes into a Task, whose live part loads into every session of it. */
const HOST_TEXT_IN_TASK = 4000;

/** The work given to a session. Goal and finish line are empty where it goes on with the Task of a session on another machine, which has them; the finish line also where the user moved a card with none to Ready. */
export interface Work {
	goal: string;
	doneWhen: string;
	kind?: WorkKind;
	mode?: WorkMode;
	/** The Note that it comes from. */
	card?: Card;
	/** The Task of the same card that it goes on from. */
	after?: After;
	/** The Task that the card had before, where the user moved it to Ready again. */
	earlier?: Earlier;
	/** What the session host says to the session, with its lines. */
	hostText?: string;
}

/** The Note that a start takes its work from (from-note.ts): one that the user marked as autonomous, or moved to Ready. */
export interface Card {
	id: string;
	/** Of one that the user moved to Ready: the parts that nobody wrote yet, which its owner writes first. */
	ready?: { missing: readonly string[] };
	/** Ties the Note to the Task and runs `make`, which makes the Task and says so, with no other start of this Note between the two; refused where the Note may not become it any more. */
	claim(make: () => string): string;
}

/** What a first prompt says of the work beside where its Task is. */
export interface WorkWords {
	kind?: WorkKind;
	mode?: WorkMode;
	card?: Pick<Card, 'id' | 'ready'>;
	after?: After;
	earlier?: Earlier;
	/** The Task has parts already, which its worker leads. */
	leads?: boolean;
	/** The Task is a part of the work of the session that starts it. */
	isPart?: boolean;
	hostText?: string;
}

/** Whom the work is for, and so where the Task's close reports: a request thread, or a session. That one starts the work itself, or the session host does (`byHost`), in the place of the user, who moved or marked the card. */
export type WorkSource = { thread: string } | { starter: HostSession; byHost?: true };

/** The id of a starter that stands for the Agent's main sessions, whichever live when the Task closes; `kalfa agents continue` writes it too. */
export const MAIN_STARTER = 'main';

export const mainStarterWords = (agent: string): string => `the main session of Agent ${agent} where the user types next`;

/** What the start of a worker or an orchestrator needs from the machine. */
export interface StartDeps {
	host: AgentHost;
	env: NodeJS.ProcessEnv;
	settings: Settings;
	/** Where the session that starts it stands between the Memory homes. */
	place: Place;
	git?: GitRun;
	now: string;
	/** Go on here with a Task that a session on another machine holds; the user said so. */
	here?: boolean;
}

/** A session that was started. */
export interface Started {
	task: string;
	/** The checkout it runs in. */
	dir: string;
	/** The host's id of the session. */
	session: string;
	/** What was done before the session started, for the output. */
	notes: string[];
}

/** Writes that the close of the Task reports to `starter` from now on. */
export function setStarter(root: string, { id, header }: TaskRecord, starter: HostSession, env: NodeJS.ProcessEnv): void {
	if (!sameSession(header.starter, starter)) changeRecord(root, id, env, `started by ${sessionWords(starter)}`, (record) => record && { ...record, header: { ...record.header, starter } });
}

/** Who gives the work, in the first prompt, and where its close reports. */
export function starterWords(agent: string, { starter, byHost }: Extract<WorkSource, { starter: HostSession }>, card: WorkWords['card'], what: string): { work: string; report: string } {
	if (!byHost) return { work: `Agent ${agent} gives this session ${what} the user asked for in session ${starter.id}`, report: 'The close reports to that session.' };
	return {
		work: `Agent ${agent} gives this session ${what} of a card that the user ${card?.ready ? 'moved to Ready' : 'marked as autonomous'}`,
		report: `The close reports to ${starter.id === MAIN_STARTER ? mainStarterWords(agent) : `session ${starter.id}`}.`,
	};
}

/** What the session of a card in Ready is told of the user's yes, and of what the card does not say yet. */
function readyLines({ id, ready }: Pick<Card, 'id' | 'ready'>): string[] {
	if (!ready) return [];
	const yes = 'The user moved this card to Ready, and that is their yes to this work. It is no yes to a payment, a change of infrastructure, an install or a secret: before such a step ask them in this session.';
	if (!ready.missing.length) return [yes];
	return [
		yes,
		`The card has ${ready.missing.map((part) => `no ${part}`).join(', ')}. Before any other work write what is missing, from the user's words, on the Task (kalfa planner task update --goal "<goal>" --done-when "<finish line>" --kind <kind>) and on the Note (kalfa planner note change ${id} with the same options); with no Done when the Task cannot close.`,
	];
}

/** The whole first prompt: kalfa's own sentences on one line, then the text of the session host with its lines. */
export const withHostText = (sentences: readonly string[], { hostText }: WorkWords): string => `${sentences.join(' ')}${hostText ? `\n\nFrom the session host:\n${hostText}` : ''}`;

/** The live part of a new Task that keeps the text of the session host, since a prompt is gone after a compaction. */
export const liveOf = ({ hostText }: Work): Live | undefined => (hostText ? withPart(noLive(), 'Notes', `The session host said at the start:\n\n${hostText.length > HOST_TEXT_IN_TASK ? `${hostText.slice(0, HOST_TEXT_IN_TASK)} …` : hostText}`) : undefined);

/** The sentences of a first prompt that name the Note that the work comes from, the Task that it goes on from and its kind, and say how autonomous work goes; none of what the Task does not have. */
export const workLines = ({ kind, mode, card, after, earlier, leads, isPart }: WorkWords, role: TaskRole, onBranch: boolean): string[] => [
	...(card ? [`Read also its Note, which has the user's words: kalfa planner note show ${card.id}.`] : []),
	...(card ? readyLines(card) : []),
	...afterLines(after, onBranch),
	...earlierLines(earlier),
	...(kind ? [`The kind of this work is ${kind}.`] : []),
	...autonomousLines(mode, role, leads),
	...(isPart ? partLines(mode) : []),
];

/** The words of the Task `before`, which goes on, or else of the new work. */
export const wordsOf = (order: Work, before: TaskRecord | undefined, env: NodeJS.ProcessEnv): WorkWords => {
	const { card, hostText } = order;
	const { kind, mode } = before?.header ?? order;
	// A card in Ready is guided, also where its Task began autonomous.
	return { kind, mode: card?.ready ? undefined : mode, card, after: before ? afterOf(before) : order.after, earlier: before ? earlierOf(before) : order.earlier, leads: !!before?.header.parts?.length, isPart: ownsParts(env[ROLE_ENV]), hostText };
};

/** Refuses a start with no goal or finish line where no earlier one made the Task, which `what` names. The owner of a card in Ready writes the finish line itself. */
export function requireWork({ goal, doneWhen, card }: Work, what: string): void {
	if (!(goal && (doneWhen || card?.ready))) throw new KalfaError(`there is no open Task ${what} to go on with: give the goal and --done-when "<finish line>" of a new one`);
}

/** The main checkout of the repository of `agent`, from the host's Project list; refused where the session does not write to the home of its Task Records, and where the Module is off, since the Task close of `who` could not report there. */
export function reportingCheckout(agent: Agent, who: TaskRole, { host, settings, place, env }: Pick<StartDeps, 'host' | 'settings' | 'place' | 'env'>): string {
	if (!agent.store) throw new KalfaError(`Agent ${agent.name} has no store, so ${aRole(who)} has no repository to work in`);
	const folder = host.folderOf(agent.store);
	if (!folder) throw new Refusal('not-in-booster', `${agent.store} is not in ${host.name}'s Project list, so kalfa cannot find its folder`);
	const main = mainCheckout(folder);
	checkTaskHome(place, main, env);
	if (!isModuleOn(MODULE, { project: loadProject(main), machine: settings, env })) {
		throw new Refusal('module-off', `the ${MODULE} Module is not on in ${main}, so the ${who}'s Task close could not report; turn it on (modules: in its kalfa.yaml, or in the machine settings)`);
	}
	return main;
}

/**
 * Before a start that goes on here with a Task of another machine (`here`):
 * brings that Task in when it is not on this machine yet. Gives the line that
 * says why it can still be missing. A start with a goal makes a new Task then,
 * since no other machine holds up the work here; one without has none to go on
 * with, and is refused with that line.
 */
export async function bringTask(agent: Agent, who: TaskRole, order: Work & ({ branch: string } | { name: string }), deps: StartDeps, homeSyncOf: HomeSyncOf | undefined): Promise<string[]> {
	if (!deps.here) return [];
	const task = taskIdOf('branch' in order ? order.branch : order.name);
	const { missing } = await findTask(reportingCheckout(agent, who, deps), task, deps.env, homeSyncOf);
	if (!missing) return [];
	if (!(order.goal && order.doneWhen)) throw new KalfaError(missing);
	return [missing];
}
