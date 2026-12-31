// A start from a Note that has the user's yes (`--note`, ADR 0005): by a session,
// which is the starter then, or by the session host itself, from no session,
// so that no turn starts in the Agent's main session. The host calls it as a
// program: a refusal has a reason, and the same call runs again after one that
// was cut off, at any point, with one Task and one session. from-note.ts says what
// the Note gives and when it may start; worker.ts and orchestrator.ts start it.
//
// What a run that was cut off did is read from what it left: the worktree, the
// Note's `task`, the Task Record and the live sessions. Two things none of these
// say, so a mark on this machine does: which Task the card had before, while the
// Note names the new one and that is not made yet; and that the session host was
// asked for a session, before the session's line of work is written. A session
// with a name runs in the main checkout beside others, so only the mark tells it.
// The host can also make the session and answer too late, or not so that it can be
// read. So the mark stays after each fault but a no of the host itself, and the
// next call looks for the session before it asks for one again.
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';
import type { Adapter } from '../../src/adapters/adapter.ts';
import { UsageError } from '../../src/cli/command.ts';
import { currentHarness } from '../../src/cli/current-harness.ts';
import { Refusal } from '../../src/cli/refusal.ts';
import type { AgentHost, HostAgentSession } from '../../src/core/agent-host.ts';
import { type Agent, TASK_ROLES, type TaskRole } from '../../src/core/agents.ts';
import { HostRefused, KalfaError } from '../../src/core/errors.ts';
import { type HostSession, sessionHere, workSessionOf } from '../../src/core/host-session.ts';
import { readLine, writeLine } from '../../src/core/line-of-work.ts';
import { machineCacheDir } from '../../src/core/machine-paths.ts';
import { HomeBusy, tryFileLock } from '../../src/core/memory/home-lock.ts';
import type { Place } from '../../src/core/memory/homes.ts';
import { nameSession } from '../../src/core/own-task.ts';
import { mainCheckout } from '../../src/core/private-dir.ts';
import { samePath } from '../../src/core/same-path.ts';
import type { Settings } from '../../src/core/settings.ts';
import { taskShortId } from '../../src/core/short-id.ts';
import { taskIdOf } from '../../src/core/task-record.ts';
import { readRecord, taskProject } from '../../src/core/task-store.ts';
import type { WorkMode } from '../../src/core/work-mode.ts';
import { worktreePath } from '../../src/core/worktree.ts';
import { readJson, writeJson } from '../sync/api.ts';
import { endEarlierSession, noteOf, ownerOfNote, workOfNote } from './from-note.ts';
import type { StartedJson } from './json.ts';
import { startOrchestrator } from './orchestrator.ts';
import { MAIN_STARTER, reportingCheckout, type Started, type WorkSource } from './start.ts';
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

const OTHER_START_MS = 45_000;
/** How long the session host can take to show a session that a run asked for, from the ask of a run that was cut off, or from the fault that ended it: longer than one answer of a host may take, and shorter than another start waits. */
const ASKED_MS = 30_000;
const LOOK_AGAIN_MS = 200;

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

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

const startsDir = (env: NodeJS.ProcessEnv): string => join(machineCacheDir(env), 'starts');

/** Runs `work` as the only start from a Note on this machine, so two at once make one Task and one session. */
async function alone<T>({ env, waitMs = OTHER_START_MS }: NoteStartDeps, work: () => Promise<T>): Promise<T> {
	for (const end = Date.now() + waitMs; ; await pause(LOOK_AGAIN_MS)) {
		const lock = tryFileLock(join(startsDir(env), 'start.lock'));
		if (lock) {
			try {
				return await work();
			} finally {
				lock.release();
			}
		}
		if (Date.now() >= end) throw new Refusal('busy', 'another start from a Note is still at work on this machine; run the command again when it is done');
	}
}

const spotSchema = z.object({
	task: z.string(),
	/** The main checkout of its repository. */
	main: z.string(),
	/** The checkout that its session works in. */
	dir: z.string(),
	role: z.enum(TASK_ROLES),
	onBranch: z.boolean(),
});
/** Where the Task of a start is. */
type Spot = z.infer<typeof spotSchema>;

const markSchema = z.object({
	/** The Task that the card had before. */
	before: z.string().optional(),
	/** The session host was asked for a session: when it was last known to be at it, and which ones lived before. */
	asked: z.object({ at: z.iso.datetime({ offset: true }), others: z.array(z.string()) }).optional(),
	/** For what it was asked. */
	spot: spotSchema.optional(),
});
type Mark = z.infer<typeof markSchema>;

/** The mark of a start that has not come to its end. */
class StartMark {
	private readonly path: string;

	private constructor(path: string) {
		this.path = path;
	}

	static of(env: NodeJS.ProcessEnv, project: string, task: string): StartMark {
		return new StartMark(join(startsDir(env), `${createHash('sha256').update(`${project} ${task}`).digest('hex').slice(0, 24)}.json`));
	}

	static all(env: NodeJS.ProcessEnv): StartMark[] {
		return readdirSync(startsDir(env))
			.filter((name) => name.endsWith('.json'))
			.map((name) => new StartMark(join(startsDir(env), name)));
	}

	read(): Mark {
		return readJson(this.path, markSchema) ?? {};
	}

	write(mark: Mark): void {
		writeJson(this.path, mark);
	}

	remove(): void {
		rmSync(this.path, { force: true });
	}

	/** The host that marks when it is asked for a session, and takes that back when it says itself that it started none. */
	watch(host: AgentHost, mark: Mark, spot: Spot): AgentHost {
		return {
			...host,
			start: (...order) => {
				const others = host.sessions().map(({ id }) => id);
				const markAsked = () => this.write({ ...mark, asked: { at: new Date().toISOString(), others }, spot });
				markAsked();
				try {
					return host.start(...order);
				} catch (error) {
					if (error instanceof HostRefused) this.write(mark);
					else if (error instanceof KalfaError) markAsked();
					throw error;
				}
			},
		};
	}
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

/** The live session on the Task: the worker in its worktree, or for a session with a name the one whose line of work says so, or that has none and was not there when a run asked for one. */
function liveSession({ task, main, dir, role, onBranch }: Spot, { asked }: Mark, host: AgentHost, env: NodeJS.ProcessEnv): HostAgentSession | undefined {
	const live = host.sessions().filter((session) => !session.shell && session.role === role);
	if (onBranch) return live.find((session) => samePath(session.dir, dir));
	const lineOf = ({ id }: HostAgentSession) => readLine(env, sessionHere(host.name, id, env));
	const isOn = (session: HostAgentSession): boolean => {
		const line = lineOf(session);
		return line?.task === task && existsSync(line.repo) && samePath(mainCheckout(line.repo), main);
	};
	return live.find(isOn) ?? (asked && live.find((session) => !asked.others.includes(session.id) && !lineOf(session) && samePath(session.dir, main)));
}

/** The same, for as long as the host can still be at the start that a run asked for. */
async function sessionThere(spot: Spot, mark: Mark, host: AgentHost, env: NodeJS.ProcessEnv): Promise<HostAgentSession | undefined> {
	for (const end = mark.asked ? Date.parse(mark.asked.at) + ASKED_MS : 0; ; await pause(LOOK_AGAIN_MS)) {
		const session = liveSession(spot, mark, host, env);
		if (session || Date.now() >= end) return session;
	}
}

/** Writes what the run that asked for the session did not come to. */
function takeSession({ task, main, dir, onBranch }: Spot, { id }: HostAgentSession, host: AgentHost, env: NodeJS.ProcessEnv): void {
	const session = sessionHere(host.name, id, env);
	if (!readLine(env, session)) writeLine(env, session, { task, repo: dir });
	if (!onBranch) nameSession(main, task, session, env);
}

/**
 * Brings the open asks of other Tasks for a session in the same main checkout to
 * their end, before one more: until its line of work says so, nothing tells which
 * of two late sessions there has which Task.
 */
async function endOtherAsks({ task, main, role }: Spot, host: AgentHost, env: NodeJS.ProcessEnv): Promise<void> {
	for (const other of StartMark.all(env)) {
		const { spot, ...mark } = other.read();
		if (!mark.asked || !spot || spot.onBranch || spot.role !== role || spot.task === task || !samePath(spot.main, main)) continue;
		const session = await sessionThere(spot, mark, host, env);
		if (session) takeSession(spot, session, host, env);
		other.write({ before: mark.before });
	}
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
	const main = reportingCheckout(agent, role, base);
	const onBranch = 'branch' in where;
	const task = taskIdOf(onBranch ? where.branch : where.name);
	if (!task) throw new UsageError('--branch or --name names no Task: give letters, digits or dashes');
	const spot: Spot = { task, main, dir: onBranch ? worktreePath(main, task) : main, role, onBranch };
	const mark = StartMark.of(env, taskProject(main, env), task);
	const left = mark.read();

	const there = findsSession && isBegun(note, spot, agent, place, env) ? await sessionThere(spot, left, host, env) : undefined;
	if (there) {
		takeSession(spot, there, host, env);
		mark.remove();
		return { how: 'here', agent, task, dir: spot.dir, session: there.id, notes: [`${host.name} session ${there.id} has Task ${task} already, so nothing was started`] };
	}

	const work = workOfNote(note, { agent, env, place, main, task, onBranch, base: onBranch ? where.base : undefined, cardBefore: left.before });
	const from: Mark = { ...(work.earlier && { before: work.earlier.task }) };
	mark.write({ ...from, asked: left.asked, spot: left.spot });
	if (!onBranch) await endOtherAsks(spot, host, env);
	const watched = { ...base, host: mark.watch(host, from, spot) };
	const source: Extract<WorkSource, { starter: HostSession }> = 'session' in caller ? { starter: caller.session } : { starter: sessionHere(host.name, caller.starter ?? MAIN_STARTER, env), byHost: true };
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
