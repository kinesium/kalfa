// What the starts of a worker and of an orchestrator share (ADR 0005): whom the
// work is for, so where the Task's close reports, what a start needs from the
// machine, and the checks that keep that close able to report.
import { type Agent, aRole, type TaskRole } from '../../src/core/agents.ts';
import type { AgentHost } from '../../src/core/agent-host.ts';
import { KalfaError } from '../../src/core/errors.ts';
import type { HomeSyncOf } from '../../src/core/home-sync.ts';
import { type HostSession, sameSession, sessionWords } from '../../src/core/host-session.ts';
import type { Place } from '../../src/core/memory/homes.ts';
import { isModuleOn } from '../../src/core/listed-modules.ts';
import { mainCheckout } from '../../src/core/private-dir.ts';
import { loadProject } from '../../src/core/project.ts';
import type { Settings } from '../../src/core/settings.ts';
import { findTask } from '../../src/core/task-arrival.ts';
import { type After, afterLines, afterOf } from '../../src/core/task-after.ts';
import { type TaskRecord, taskIdOf } from '../../src/core/task-record.ts';
import { changeRecord, checkTaskHome } from '../../src/core/task-store.ts';
import type { WorkKind } from '../../src/core/work-kind.ts';
import type { WorkMode } from '../../src/core/work-mode.ts';
import type { GitRun } from '../../src/core/worktree.ts';
import { autonomousLines } from './autonomous.ts';

const MODULE = 'agents';

/** The work given to a session. Both are empty where it goes on with the Task of a session on another machine, which has them. */
export interface Work {
	goal: string;
	doneWhen: string;
	kind?: WorkKind;
	mode?: WorkMode;
	/** The Note that it comes from. */
	card?: Card;
	/** The Task of the same card that it goes on from. */
	after?: After;
}

/** The marked Note that a start takes its work from (from-note.ts). */
export interface Card {
	id: string;
	/** Ties the Note to the Task and runs `make`, which makes the Task and says so, with no other start of this Note between the two; refused where the Note may not become it any more. */
	claim(make: () => string): string;
}

/** What a first prompt says of the work beside where its Task is. */
export interface WorkWords {
	kind?: WorkKind;
	mode?: WorkMode;
	card?: Pick<Card, 'id'>;
	after?: After;
}

/** Whom the work is for, and so where the Task's close reports: a request thread, or the session that starts the worker. */
export type WorkSource = { thread: string } | { starter: HostSession };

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

/** The sentences of a first prompt that name the Note that the work comes from, the Task that it goes on from and its kind, and say how autonomous work goes; none of what the Task does not have. */
export const workLines = ({ kind, mode, card, after }: WorkWords, role: TaskRole, onBranch: boolean): string[] => [
	...(card ? [`Read also its Note, which has the user's words: kalfa planner note show ${card.id}.`] : []),
	...afterLines(after, onBranch),
	...(kind ? [`The kind of this work is ${kind}.`] : []),
	...autonomousLines(mode, role),
];

/** The words of the Task `earlier`, which goes on, or else of the new work. */
export const wordsOf = (order: Work, earlier: TaskRecord | undefined): WorkWords => {
	const { kind, mode } = earlier?.header ?? order;
	return { kind, mode, card: order.card, after: earlier ? afterOf(earlier) : order.after };
};

/** Refuses a start with no goal or finish line where no earlier one made the Task, which `what` names. */
export function requireWork({ goal, doneWhen }: Work, what: string): void {
	if (!(goal && doneWhen)) throw new KalfaError(`there is no open Task ${what} to go on with: give the goal and --done-when "<finish line>" of a new one`);
}

/** The main checkout of the repository of `agent`, from the host's Project list; refused where the session does not write to the home of its Task Records, and where the Module is off, since the Task close of `who` could not report there. */
export function reportingCheckout(agent: Agent, who: TaskRole, { host, settings, place, env }: Pick<StartDeps, 'host' | 'settings' | 'place' | 'env'>): string {
	if (!agent.store) throw new KalfaError(`Agent ${agent.name} has no store, so ${aRole(who)} has no repository to work in`);
	const folder = host.folderOf(agent.store);
	if (!folder) throw new KalfaError(`${agent.store} is not in ${host.name}'s Project list, so kalfa cannot find its folder`);
	const main = mainCheckout(folder);
	checkTaskHome(place, main, env);
	if (!isModuleOn(MODULE, { project: loadProject(main), machine: settings, env })) {
		throw new KalfaError(`the ${MODULE} Module is not on in ${main}, so the ${who}'s Task close could not report; turn it on (modules: in its kalfa.yaml, or in the machine settings)`);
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
