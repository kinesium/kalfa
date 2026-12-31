// One session for one start (ADR 0005): a session host can make the session that
// it was asked for and answer too late, or not so that it can be read. So a mark
// on this machine says that it was asked, and stays after each fault but a no of
// the host itself. The next call of the same start looks for that session before
// it asks for one again. A start from a Note (note-start.ts) keeps in the mark also
// which Task the card had before. `kalfa agents continue` has a note of its own
// (continue-run.ts), a request session has a mark of its Agent (request-start.ts),
// and both look in the same way.
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';
import { Refusal } from '../../src/cli/refusal.ts';
import type { AgentHost, HostAgentSession } from '../../src/core/agent-host.ts';
import { type Agent, TASK_ROLES, type TaskRole } from '../../src/core/agents.ts';
import { HostRefused, KalfaError } from '../../src/core/errors.ts';
import { sameSession, sessionHere } from '../../src/core/host-session.ts';
import { readLine, writeLine } from '../../src/core/line-of-work.ts';
import { machineCacheDir } from '../../src/core/machine-paths.ts';
import { tryFileLock } from '../../src/core/memory/home-lock.ts';
import { lineRecord, nameSession } from '../../src/core/own-task.ts';
import { mainCheckout } from '../../src/core/private-dir.ts';
import { samePath } from '../../src/core/same-path.ts';
import { taskIdOf } from '../../src/core/task-record.ts';
import { readRecord, taskProject } from '../../src/core/task-store.ts';
import { worktreePath } from '../../src/core/worktree.ts';
import { readJson, writeJson } from '../sync/api.ts';
import { taskHeldBy } from './elsewhere.ts';
import { reportingCheckout, setStarter, type StartDeps, type Started, type WorkSource } from './start.ts';

const OTHER_START_MS = 45_000;
/** How long the session host can take to show a session that a run asked for, from the ask of a run that was cut off, or from the fault that ended it: longer than one answer of a host may take, and shorter than another start waits. */
const ASKED_MS = 30_000;
const LOOK_AGAIN_MS = 200;

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export const startsDir = (env: NodeJS.ProcessEnv): string => join(machineCacheDir(env), 'starts');

/** Runs `work` with no other start of its kind (`lock`) beside it on this machine, so two at once make one session: without a `lock` those from a Note or with a name, which make one Task too. */
export async function alone<T>({ env, waitMs = OTHER_START_MS, lock: name = 'start.lock' }: { env: NodeJS.ProcessEnv; waitMs?: number; lock?: string }, work: () => Promise<T>): Promise<T> {
	for (const end = Date.now() + waitMs; ; await pause(LOOK_AGAIN_MS)) {
		const lock = tryFileLock(join(startsDir(env), name));
		if (lock) {
			try {
				return await work();
			} finally {
				lock.release();
			}
		}
		if (Date.now() >= end) throw new Refusal('busy', 'another start is still at work on this machine; run the command again when it is done');
	}
}

/** What `look` finds, for as long as a session that the host was asked for at `at` can still come. */
export async function lookSince<T>(at: string, look: () => T | undefined): Promise<T | undefined> {
	for (const end = Date.parse(at) + ASKED_MS; ; await pause(LOOK_AGAIN_MS)) {
		const found = look();
		if (found || Date.now() >= end) return found;
	}
}

/** The session host was asked for a session: when it was last known to be at it, and which ones lived before. */
export const askedSchema = z.object({ at: z.iso.datetime({ offset: true }), others: z.array(z.string()) });
type Asked = z.infer<typeof askedSchema>;

/** Asks the host for a session, with a word to `mark` before that and after a fault, and `undefined` to it when the host says itself that it started none. */
export function startMarked(host: AgentHost, order: Parameters<AgentHost['start']>, mark: (asked: Asked | undefined) => void): string {
	const others = host.sessions().map(({ id }) => id);
	const markAsked = () => mark({ at: new Date().toISOString(), others });
	markAsked();
	try {
		return host.start(...order);
	} catch (error) {
		if (error instanceof HostRefused) mark(undefined);
		else if (error instanceof KalfaError) markAsked();
		throw error;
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
export type Spot = z.infer<typeof spotSchema>;

/** The branch or the name of the work. */
export type Where = { branch: string } | { name: string };

/** Where the start puts its Task; none where the branch or the name gives no id of one. */
export function spotOf(agent: Agent, role: TaskRole, where: Where, deps: Pick<StartDeps, 'host' | 'settings' | 'place' | 'env'>): Spot | undefined {
	const main = reportingCheckout(agent, role, deps);
	const onBranch = 'branch' in where;
	const task = taskIdOf(onBranch ? where.branch : where.name);
	return task ? { task, main, dir: onBranch ? worktreePath(main, task) : main, role, onBranch } : undefined;
}

const markSchema = z.object({
	/** The Task that the card had before. */
	before: z.string().optional(),
	asked: askedSchema.optional(),
	/** For what it was asked. */
	spot: spotSchema.optional(),
});
export type Mark = z.infer<typeof markSchema>;

/** The mark of a start that has not come to its end. */
export class StartMark {
	private readonly path: string;

	private constructor(path: string) {
		this.path = path;
	}

	static of(env: NodeJS.ProcessEnv, { main, task }: Pick<Spot, 'main' | 'task'>): StartMark {
		return new StartMark(join(startsDir(env), `${createHash('sha256').update(`${taskProject(main, env)} ${task}`).digest('hex').slice(0, 24)}.json`));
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
		return { ...host, start: (...order) => startMarked(host, order, (asked) => this.write(asked ? { ...mark, asked, spot } : mark)) };
	}
}

/** The live session on the Task: the worker in its worktree, or for a session with a name the one that the Task Record names or whose line of work says so, or that has no line and was not there when a run asked for one. */
function liveSession({ task, main, dir, role, onBranch }: Spot, { asked }: Mark, host: AgentHost, env: NodeJS.ProcessEnv): HostAgentSession | undefined {
	const live = host.sessions().filter((session) => !session.shell && !session.ended && session.role === role);
	if (onBranch) return live.find((session) => samePath(session.dir, dir));
	const nameOf = ({ id }: HostAgentSession) => sessionHere(host.name, id, env);
	const lineOf = (session: HostAgentSession) => readLine(env, nameOf(session));
	const named = lineRecord({ repo: main, task }, env)?.header.session;
	const isOn = (session: HostAgentSession): boolean => {
		if (sameSession(named, nameOf(session))) return true;
		const line = lineOf(session);
		return line?.task === task && existsSync(line.repo) && samePath(mainCheckout(line.repo), main);
	};
	return live.find(isOn) ?? (asked && live.find((session) => !asked.others.includes(session.id) && !lineOf(session) && samePath(session.dir, main)));
}

/** The same, for as long as the host can still be at the start that a run asked for. */
export async function sessionThere(spot: Spot, mark: Mark, host: AgentHost, env: NodeJS.ProcessEnv): Promise<HostAgentSession | undefined> {
	const look = () => liveSession(spot, mark, host, env);
	return mark.asked ? lookSince(mark.asked.at, look) : look();
}

/** Writes what the run that asked for the session did not come to. */
export function takeSession({ task, main, dir, onBranch }: Spot, { id }: HostAgentSession, host: AgentHost, env: NodeJS.ProcessEnv): void {
	const session = sessionHere(host.name, id, env);
	if (!readLine(env, session)) writeLine(env, session, { task, repo: dir });
	if (!onBranch) nameSession(main, task, session, env);
}

/**
 * Brings the open asks of other Tasks for a session in the same main checkout to
 * their end, before one more: until its line of work says so, nothing tells which
 * of two late sessions there has which Task.
 */
export async function endOtherAsks({ task, main, role }: Spot, host: AgentHost, env: NodeJS.ProcessEnv): Promise<void> {
	for (const other of StartMark.all(env)) {
		const { spot, ...mark } = other.read();
		if (!mark.asked || !spot || spot.onBranch || spot.role !== role || spot.task === task || !samePath(spot.main, main)) continue;
		const session = await sessionThere(spot, mark, host, env);
		if (session) takeSession(spot, session, host, env);
		if (mark.before) other.write({ before: mark.before });
		else other.remove();
	}
}

/** The session that the host made for an earlier run of this start and answered too late: it has the Task from now on, and the close reports to `source`. None where no run asked for one or none came, and where the start itself has to say why the Task is not its own. */
export async function lateSession(spot: Spot, mark: StartMark, source: WorkSource, host: AgentHost, env: NodeJS.ProcessEnv): Promise<Started | undefined> {
	const { main, task, dir, role, onBranch } = spot;
	const left = mark.read();
	if (!left.asked || left.spot?.role !== role || left.spot.onBranch !== onBranch) return undefined;
	const record = readRecord(main, task, env);
	if (record?.header.status !== 'open' || taskHeldBy(task, main, record.header.session ?? record.header.starter, env)) return undefined;
	if ('thread' in source ? record.header.thread !== source.thread : !record.header.starter) return undefined;
	const session = await sessionThere(spot, left, host, env);
	if (!session) return undefined;
	takeSession(spot, session, host, env);
	if ('starter' in source) setStarter(main, record, source.starter, env);
	mark.remove();
	return { task, dir, session: session.id, notes: [`${host.name} session ${session.id} came late, from an earlier run of this start: it has Task ${task} now, and no second one was started`] };
}

/**
 * Runs `start`, a start by a session with no Note, so that the same one again takes
 * a session that came late. Those with a name run one after the other, since they
 * share the main checkout. One on a branch has a worktree of its own and builds it,
 * so several of them run side by side.
 */
export async function startOnce(role: TaskRole, source: WorkSource, agent: Agent, where: Where, deps: StartDeps, start: (host: AgentHost) => Started): Promise<Started> {
	const { host, env } = deps;
	const spot = spotOf(agent, role, where, deps);
	if (!spot) return start(host);
	const run = async (): Promise<Started> => {
		const mark = StartMark.of(env, spot);
		const late = await lateSession(spot, mark, source, host, env);
		if (late) return late;
		if (!spot.onBranch) await endOtherAsks(spot, host, env);
		const { before } = mark.read();
		const started = start(mark.watch(host, { before }, spot));
		mark.remove();
		return started;
	};
	return spot.onBranch ? run() : alone(deps, run);
}
