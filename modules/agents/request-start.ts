// One request session for one start (ADR 0005), as start-once.ts has it for a
// Task: a session host can make the session of a thread and answer too late, and
// then the thread does not name it. So a mark on this machine says for which side
// of which thread the host was asked, from before the ask until the thread names
// the session, and the next nudge looks for that session first. Nothing in the
// host's list tells the late sessions of two threads apart. So an Agent has one
// mark, its request sessions start one after the other, and the next start first
// brings an open mark of another thread to its end.
import { createHash } from 'node:crypto';
import { rmSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';
import type { AgentHost, HostAgentSession } from '../../src/core/agent-host.ts';
import { type HostSession, sameSession, sessionHere } from '../../src/core/host-session.ts';
import { allHomes } from '../../src/core/memory/homes.ts';
import { samePath } from '../../src/core/same-path.ts';
import { readJson, writeJson } from '../sync/api.ts';
import type { NudgeSide } from './nudge.ts';
import { alone, askedSchema, lookSince, startMarked, startsDir } from './start-once.ts';
import { isWorkedBy, readThread, scanThreads, type Thread, writeReached } from './threads.ts';

const markSchema = z.object({ thread: z.string(), side: z.enum(['asker', 'receiver']), dir: z.string(), asked: askedSchema });
type Mark = z.infer<typeof markSchema>;

/** One side of a thread, with its Agent and the home of both. */
export interface ThreadSide {
	agent: string;
	home: string;
	/** The id of the thread. */
	thread: string;
	side: NudgeSide;
}

const nameOf = ({ agent, home }: ThreadSide): string => createHash('sha256').update(`${home} ${agent}`).digest('hex').slice(0, 24);
const markPath = (of: ThreadSide, env: NodeJS.ProcessEnv): string => join(startsDir(env), 'requests', `${nameOf(of)}.json`);
const readMark = (of: ThreadSide, env: NodeJS.ProcessEnv): Mark | undefined => readJson(markPath(of, env), markSchema);
const removeMark = (of: ThreadSide, env: NodeJS.ProcessEnv): void => rmSync(markPath(of, env), { force: true });

/** Whether the host was asked for a session for this side, and the thread does not name that one yet. */
export function isAsked(of: ThreadSide, env: NodeJS.ProcessEnv): boolean {
	const mark = readMark(of, env);
	return mark?.thread === of.thread && mark.side === of.side;
}

/** The thread names the session of this side now. */
export function endMark(of: ThreadSide, env: NodeJS.ProcessEnv): void {
	if (isAsked(of, env)) removeMark(of, env);
}

/** Runs `work` with no other start of a request session of the Agent beside it on this machine. */
export const aloneForAgent = <T>(of: ThreadSide, env: NodeJS.ProcessEnv, work: () => Promise<T>): Promise<T> => alone({ env, lock: `request-${nameOf(of)}.lock` }, work);

/** Starts the request session of this side; the mark stays until endMark. */
export function startRequest(of: ThreadSide, dir: string, prompt: string, host: AgentHost, env: NodeJS.ProcessEnv): HostSession {
	const { thread, side } = of;
	const id = startMarked(host, [dir, of.agent, 'request', prompt], (asked) => (asked ? writeJson(markPath(of, env), { thread, side, dir, asked } satisfies Mark) : removeMark(of, env)));
	return sessionHere(host.name, id, env);
}

function madeFor({ thread, dir, asked }: Mark, { agent }: ThreadSide, host: AgentHost, env: NodeJS.ProcessEnv): Promise<HostAgentSession | undefined> {
	return lookSince(asked.at, () => {
		const made = host.sessions().filter((session) => session.role === 'request' && session.agent === agent && !session.shell && !asked.others.includes(session.id) && samePath(session.dir, dir));
		if (!made.length) return undefined;
		const others = scanThreads(allHomes(env)).threads.filter(({ id }) => id !== thread);
		return made.find(({ id }) => !others.some((other) => isWorkedBy(other, sessionHere(host.name, id, env))));
	});
}

/** Brings the open mark of the Agent to its end: a session that came late is written in the thread it was made for. Returns that one when it is of this side. Only within aloneForAgent. */
export async function takeLate(of: ThreadSide, host: AgentHost, env: NodeJS.ProcessEnv): Promise<HostSession | undefined> {
	const mark = readMark(of, env);
	if (!mark) return undefined;
	const made = await madeFor(mark, of, host, env);
	const session = made && sessionHere(host.name, made.id, env);
	const isOwn = isAsked(of, env);
	if (session && !sameSession(readThread([of.home], mark.thread).sessions?.[mark.side], session)) {
		writeReached({ home: of.home, id: mark.thread }, { sessions: { [mark.side]: session } }, `request late ${mark.thread} (${of.agent})`);
	}
	removeMark(of, env);
	return isOwn ? session : undefined;
}

/** The thread, which has ended, as it is now, with the sessions that came late for it. */
export async function withLate(thread: Thread, host: AgentHost, env: NodeJS.ProcessEnv): Promise<Thread> {
	const { home, id, from, to } = thread;
	const sides: ThreadSide[] = [{ agent: from.agent, home, thread: id, side: 'asker' }, { agent: to, home, thread: id, side: 'receiver' }];
	for (const of of sides.filter((side) => isAsked(side, env))) await aloneForAgent(of, env, () => takeLate(of, host, env));
	return readThread([home], id);
}
