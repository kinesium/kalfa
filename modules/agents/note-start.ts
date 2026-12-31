// A start from a Note that has the user's yes (`--note`, ADR 0005): by a session,
// which is the starter then, or by the session host itself, from no session,
// so that no turn starts in the Agent's main session. The host calls it as a
// program: a refusal has a reason, and the same call runs again after one that
// was cut off, at any point, with one Task and one session. from-note.ts says what
// the Note gives and when it may start; worker.ts and orchestrator.ts start it.
//
// What a run that was cut off did is read from what it left: the worktree, the
// Note's `task`, the Task Record and the live sessions. Two things none of these
// say, so a mark on this machine does (start-once.ts): which Task the card had
// before, while the Note names the new one and that is not made yet; and that the
// session host was asked for a session, before the session's line of work is
// written. A session with a name runs in the main checkout beside others, so only
// the mark tells it.
import type { Adapter } from '../../src/adapters/adapter.ts';
import { UsageError } from '../../src/cli/command.ts';
import { currentHarness } from '../../src/cli/current-harness.ts';
import { Refusal } from '../../src/cli/refusal.ts';
import type { AgentHost } from '../../src/core/agent-host.ts';
import type { Agent, TaskRole } from '../../src/core/agents.ts';
import { KalfaError } from '../../src/core/errors.ts';
import { type HostSession, sessionHere, workSessionOf } from '../../src/core/host-session.ts';
import { HomeBusy } from '../../src/core/memory/home-lock.ts';
import type { Place } from '../../src/core/memory/homes.ts';
import type { Settings } from '../../src/core/settings.ts';
import { taskShortId } from '../../src/core/short-id.ts';
import { readRecord, taskProject } from '../../src/core/task-store.ts';
import type { WorkMode } from '../../src/core/work-mode.ts';
import { endEarlierSession, noteOf, ownerOfNote, workOfNote } from './from-note.ts';
import type { StartedJson } from './json.ts';
import { startOrchestrator } from './orchestrator.ts';
import { MAIN_STARTER, type Started, type WorkSource } from './start.ts';
import { alone, endOtherAsks, lateSession, type Mark, sessionThere, spotOf, type Spot, StartMark, takeSession } from './start-once.ts';
import { startWorker, type WorkerDeps } from './worker.ts';

export interface NoteOrder {
	note: string;
	role: TaskRole;
	where: { name: string } | { branch: string; base?: string };
	plan?: string;
	/** What the session host says to the session. */
	hostText?: string;
}

/** Who starts it: a session of an Agent, or the session host itself, with the session beside which the report is to lie, where it names one. */
export type NoteCaller = { session: HostSession; agent: Agent; place: Place } | { starter?: string };

export interface NoteStartDeps {
	env: NodeJS.ProcessEnv;
	host: AgentHost;
	settings: Settings;
	adapters: ReadonlyMap<string, Adapter>;
	now: string;
	/** Answers with the live session of an earlier run in the place of a refusal, as a program needs it. */
	findsSession: boolean;
	/** How long another start on this machine may take, when not as long as a program waits. */
	waitMs?: number;
}

export interface NoteStarted extends Started {
	how: StartedJson['how'];
	agent: Agent;
	mode?: WorkMode;
}

/** Whether no session runs this, neither one of a session host nor one of a harness: a socket of booster alone names none. */
export const isFromNoSession = (env: NodeJS.ProcessEnv, adapters: ReadonlyMap<string, Adapter>): boolean => !workSessionOf(env) && !currentHarness(env, adapters);

const HOST_TEXT_MAX = 32_000;
/** Those that a terminal acts on; the session host types the text into one. */
const CONTROLS = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/g;

/** The text that the session host gives for the session, with its lines; none where it is empty. */
export function hostTextIn(stdin: string): string | undefined {
	if (stdin.length > HOST_TEXT_MAX) throw new UsageError(`the text on stdin has ${stdin.length} characters, and a first prompt takes at most ${HOST_TEXT_MAX}`);
	return stdin.replace(/\r\n?/g, '\n').replace(CONTROLS, '').trim() || undefined;
}

/** The session named by `--starter`, by the host's id of it. */
export function starterIn(id: string | undefined): string | undefined {
	if (id !== undefined && !/^[\w.:%@-]{1,200}$/.test(id)) throw new UsageError("--starter is the session host's id of a session");
	return id;
}

/** The host for a program: that it does not answer is a reason of its own, and a session whose agent has ended does not count. */
function answering(host: AgentHost): AgentHost {
	const asked = <T>(ask: () => T): T => {
		try {
			return ask();
		} catch (error) {
			throw error instanceof KalfaError ? new Refusal('no-host', error.message) : error;
		}
	};
	return { ...host, sessions: () => asked(() => host.sessions()).filter(({ ended }) => !ended), folderOf: (key) => asked(() => host.folderOf(key)) };
}

/** Whether the Note names the Task of this start, and that is open. */
function isBegun(note: string, { task, main }: Spot, agent: Agent, place: Place, env: NodeJS.ProcessEnv): boolean {
	const has = noteOf(note, { env, place, store: agent.store }).value.task;
	return has?.id === task && has.key === undefined && readRecord(main, task, env)?.header.status === 'open';
}

async function start({ note, role, where, plan, hostText }: NoteOrder, caller: NoteCaller, deps: NoteStartDeps): Promise<NoteStarted> {
	const { env, settings, adapters, now, findsSession } = deps;
	const host = findsSession ? answering(deps.host) : deps.host;
	const { agent, place } = 'session' in caller ? caller : ownerOfNote(note, env);
	const base: WorkerDeps = { host, env, settings, place, adapters, now };
	const spot = spotOf(agent, role, where, base);
	if (!spot) throw new UsageError('--branch or --name names no Task: give letters, digits or dashes');
	const { task, main, onBranch } = spot;
	const source: Extract<WorkSource, { starter: HostSession }> = 'session' in caller ? { starter: caller.session } : { starter: sessionHere(host.name, caller.starter ?? MAIN_STARTER, env), byHost: true };
	const mark = StartMark.of(env, spot);
	const left = mark.read();

	const begun = (findsSession || !!left.asked) && isBegun(note, spot, agent, place, env);
	const there = findsSession && begun ? await sessionThere(spot, left, host, env) : undefined;
	if (there) {
		takeSession(spot, there, host, env);
		mark.remove();
		return { how: 'here', agent, task, dir: spot.dir, session: there.id, notes: [`${host.name} session ${there.id} has Task ${task} already, so nothing was started`] };
	}
	const late = !findsSession && begun ? await lateSession(spot, mark, source, host, env) : undefined;
	if (late) return { ...late, how: 'here', agent, mode: readRecord(main, task, env)?.header.mode };

	const work = workOfNote(note, { agent, env, place, main, task, onBranch, base: 'branch' in where ? where.base : undefined, cardBefore: left.before });
	const from: Mark = { ...(work.earlier && { before: work.earlier.task }) };
	mark.write({ ...from, asked: left.asked, spot: left.spot });
	if (!onBranch) await endOtherAsks(spot, host, env);
	const watched = { ...base, host: mark.watch(host, from, spot) };
	const order = { ...where, ...work, hostText };
	const started = role === 'worker' ? startWorker(source, agent, order, watched) : startOrchestrator(source, agent, { ...order, name: task, plan }, watched);
	mark.remove();
	const ended = endEarlierSession(work, started, base);
	return { ...started, how: 'started', agent, mode: work.mode, notes: [...started.notes, ...(ended ? [ended] : [])] };
}

/** Starts the work of a Note; a Refusal says why not, and where that can pass the same call goes on. */
export async function startFromNote(order: NoteOrder, caller: NoteCaller, deps: NoteStartDeps): Promise<NoteStarted> {
	try {
		return await alone(deps, () => start(order, caller, deps));
	} catch (error) {
		throw error instanceof HomeBusy ? new Refusal('busy', error.message) : error;
	}
}

/** The start as a program reads it. */
export function startedJson({ how, agent, task, dir, session, notes }: NoteStarted, { note, role, where }: NoteOrder, host: AgentHost, env: NodeJS.ProcessEnv): StartedJson {
	const project = taskProject(dir, env);
	return {
		action: 'start',
		note,
		task,
		shortId: taskShortId(project, task),
		project,
		agent: agent.name,
		role,
		how,
		session: sessionHere(host.name, session, env),
		dir,
		branch: 'branch' in where ? where.branch : undefined,
		notes: notes.flatMap((text) => text.split('\n')),
	};
}
