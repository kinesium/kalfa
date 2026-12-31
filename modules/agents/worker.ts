// A worker session (ADR 0005): a session of an Agent that does one Task. Two
// starts give it its work: `kalfa agents worker --for` gives the work of a
// request thread that is taken, or answered and not done yet, and `kalfa agents
// worker` gives work the user asked of the session that runs it (the Agent's
// main session, mostly). Work whose result is
// a file of the repository gets a branch, and a worktree of its own to do it in;
// work with none (research, a diagnosis, an install) gets a name, and runs in
// the main checkout, where it changes no file (named-start.ts). Both start the
// Task with its source in the record (the thread, or the starting session), and
// start the worker through the Agent host with the Task as its first prompt. The
// Task's close reports to that source: in the thread, with a nudge to the
// session on it, or to the starting session. An orchestrator, and a worker that
// leads, gets the result as a prompt. In a session the user talks to it waits for their next prompt
// (results.ts), and one that waits is reported. A done thread has no session, so
// there the Agent's main sessions get the result. With the close the work of the
// session is over, whatever came of the Task, and the host hears so once the
// result is left: it keeps the session, so that the user can still talk to it,
// until they have seen the result, and then ends it. A host from before this ends
// it with its turn, so there one whose Done when does not hold stays open. A
// worker that finds a second part starts it and leads its Task from then on
// (leads.ts). An orchestrator's Task reports and ends its session the same way
// (orchestrator.ts starts one).
import { basename, dirname, join } from 'node:path';
import { startTask } from '../planner/api.ts';
import { taskWorktree, type TaskWorktreeDeps } from '../../src/cli/task-worktree.ts';
import type { Agent, Role, TaskRole } from '../../src/core/agents.ts';
import { Refusal } from '../../src/cli/refusal.ts';
import { type AgentHost, endSession, UnknownRole } from '../../src/core/agent-host.ts';
import { KalfaError } from '../../src/core/errors.ts';
import { holdsCommit } from '../../src/core/git.ts';
import { type HostSession, hostSessionOf, isElsewhere, sessionHere, sessionWords } from '../../src/core/host-session.ts';
import { writeLine } from '../../src/core/line-of-work.ts';
import { oneLine } from '../../src/core/one-line.ts';
import { isNamed } from '../../src/core/own-task.ts';
import { loadProject } from '../../src/core/project.ts';
import { mainCheckout } from '../../src/core/private-dir.ts';
import { samePath } from '../../src/core/same-path.ts';
import { DONE_WHEN_PART, nextCardsOf, notCheckedOf, reasonOf, type TaskRecord, taskIdOf, verdictOf, verdictWords } from '../../src/core/task-record.ts';
import { roleOfTask } from '../../src/core/task-role.ts';
import { readRecord, taskProject } from '../../src/core/task-store.ts';
import { worktreePath } from '../../src/core/worktree.ts';
import { goOnHere, heldTask, heldThread, sideHeldBy, taskHeldBy } from './elsewhere.ts';
import { type NamedOrder, startNamed } from './named-start.ts';
import { type Nudge, nudgeTo } from './nudge.ts';
import { isActor, leaveFor, receiverOf, takesPrompts } from './results.ts';
import { liveOf, reportingCheckout, requireWork, setStarter, type StartDeps, type Started, starterWords, withHostText, type Work, workLines, type WorkSource, type WorkWords, wordsOf } from './start.ts';
import { startOnce } from './start-once.ts';
import { applyVerb, type Thread } from './threads.ts';
import { isFinished } from './work-over.ts';

/** Work whose result is a file of the repository, such as code, a Plan page or a mockup. */
export interface BranchOrder extends Work {
	branch: string;
	/** The commit a new branch starts from; origin's default branch when none. */
	base?: string;
}

/** Work under a name has no such file: its result is the answer in the Task Record. */
export type WorkerOrder = BranchOrder | NamedOrder;

/** A worker's start can also make its worktree. */
export type WorkerDeps = StartDeps & TaskWorktreeDeps;

const sourceWords = (agent: string, source: WorkSource, card: WorkWords['card']): { work: string; report: string } =>
	'thread' in source
		? { work: `Agent ${agent} gives this session the work of request thread ${source.thread} (kalfa agents request show ${source.thread})`, report: "The close reports to the thread's own session, which answers the thread." }
		: starterWords(agent, source, card, 'byHost' in source ? 'the work' : 'work');

export const readTask = (task: string): string => `Read the Task: kalfa planner task show --brief --task ${task}.`;

/** How a worker on a branch works. */
export const WORKER_LINE = "Do it under this repository's rules; record each logical Section with kalfa planner section close, and close the Task with kalfa planner task close when its Done when holds or cannot hold.";

/** The first prompt of a worker on a branch: one line, but for the text of the host, since the host types it into the session. */
export function workerPrompt(agent: string, source: WorkSource, task: string, branch: string, words: WorkWords = {}): string {
	const { work, report } = sourceWords(agent, source, words.card);
	return withHostText([`kalfa worker: ${work} as Task ${task}, in this worktree on branch ${branch}.`, readTask(task), ...workLines(words, 'worker', true), WORKER_LINE, report], words);
}

/** How a worker with a name works, since its Task has no checkout of its own; its first prompt and each of its session starts say it. */
export const NAMED_WORKER_LINE =
	"This worker has no branch: it works in the repository's main checkout, which other sessions use too, so change no file of a repository there and commit nothing. Keep your files in your scratch folder. The result is the answer in the Task Record: write it in the Sections (kalfa planner section close) and in the Task close.";

export const NAMED_CLOSE_LINE = "Do the work under this repository's rules, and close the Task with kalfa planner task close when its Done when holds or cannot hold.";

/** The first prompt of a worker with a name. */
export function namedWorkerPrompt(agent: string, source: WorkSource, task: string, words: WorkWords = {}): string {
	const { work, report } = sourceWords(agent, source, words.card);
	return withHostText([`kalfa worker: ${work} as Task ${task}.`, readTask(task), ...workLines(words, 'worker', false), NAMED_WORKER_LINE, NAMED_CLOSE_LINE, report], words);
}

/** The command that gives work of this source to a worker, up to the branch or the name. */
const commandOf = (source: WorkSource): string => ('thread' in source ? `kalfa agents worker --for ${source.thread}` : 'kalfa agents worker');

/** Whether the Task Record is one an earlier start for the same source made, on a branch; one with a name has a starter too and is of another start. */
const isFrom = (record: TaskRecord, source: WorkSource): boolean => !isNamed(record) && ('thread' in source ? record.header.thread === source.thread : !!record.header.starter);

/** The Task of an earlier start for this source, so a start that failed after the Task is made can run again, and one that a session on another machine holds (`moves`) goes on here; `notes` say what is known of that one. */
function earlierTask(root: string, task: string, source: WorkSource, branch: string, { env, here }: StartDeps): { record: TaskRecord; notes: string[]; moves: boolean } | undefined {
	const record = readRecord(root, task, env);
	if (!record) return undefined;
	if (!isFrom(record, source) || record.header.status !== 'open') {
		throw new Refusal('name-taken', `Task '${task}' exists (${record.header.status}${record.header.thread ? `, for thread ${record.header.thread}` : ''}); name another branch`);
	}
	// The worker runs on the machine of the session that started it.
	const held = taskHeldBy(task, root, record.header.starter, env);
	if (!held) return { record, notes: [], moves: false };
	return { record, notes: goOnHere(heldTask(record, root, held, `${commandOf(source)} --branch ${branch} --here`, env), here, env), moves: true };
}

/** Starts a worker on a branch, in a worktree of the Agent's repository. */
function startOnBranch(source: WorkSource, agent: Agent, order: BranchOrder, deps: WorkerDeps): Started {
	const main = reportingCheckout(agent, 'worker', deps);
	const task = taskIdOf(order.branch);
	const earlier = earlierTask(main, task, source, order.branch, deps);
	const path = worktreePath(main, task);
	const running = deps.host.sessions().find((s) => s.role === 'worker' && samePath(s.dir, path) && !isFinished(s, deps.host, deps.env));
	if (running) throw new Refusal('name-taken', `worker session ${running.id} already works in ${path}; name another branch for other work`);
	if (!earlier) requireWork(order, `'${task}'`);
	if (earlier?.moves && 'starter' in source) setStarter(main, earlier.record, source.starter, deps.env);
	const worktree = taskWorktree(main, order.branch, deps, order.base);
	const { after, earlier: cardBefore, base } = order;
	if (after?.branch && base && !earlier && !holdsCommit(worktree.path, base)) throw new Refusal('name-taken', `the branch ${order.branch} exists and does not have the work of Task ${after.task}, from which this one goes on; give another --branch`);
	const notes = [...(earlier?.notes ?? []), worktree.note];
	const claimed = (make: () => string): string => (order.card ? order.card.claim(make) : make());
	if (earlier) {
		notes.push(
			claimed(() => {
				// The session host names whom the result is for at each call.
				if ('starter' in source && source.byHost) setStarter(main, earlier.record, source.starter, deps.env);
				return `Task ${task} exists for this ${'thread' in source ? 'thread' : 'work'}: using it`;
			}),
		);
	} else {
		const project = loadProject(worktree.path);
		if (!project) throw new KalfaError(`${worktree.path} is not a repository`);
		const { goal, doneWhen, kind, mode } = order;
		notes.push(`Task ${task} started: ${claimed(() => startTask(project, task, { goal, doneWhen: doneWhen || undefined, kind, mode, after, earlier: cardBefore, live: liveOf(order), ...source }, deps.env))}`);
	}
	let session: string;
	try {
		session = deps.host.start(worktree.path, agent.name, 'worker', workerPrompt(agent.name, source, task, order.branch, wordsOf(order, earlier?.record, deps.env)));
	} catch (error) {
		const why = `${deps.host.name} could not start the worker session: ${(error as Error).message}. Task ${task} and its worktree stay, so the same command can run again`;
		throw error instanceof UnknownRole ? new Refusal('old-host', why) : new Refusal('not-started', why, { task });
	}
	// The worker's Resets go on with its Task before it has written a line of its own.
	writeLine(deps.env, sessionHere(deps.host.name, session, deps.env), { task, repo: worktree.path });
	return { task, dir: worktree.path, session, notes };
}

/** Starts a worker of `agent` for `source`, on a branch or under a name, after the checks that keep its close able to report. */
export const startWorker = (source: WorkSource, agent: Agent, order: WorkerOrder, deps: WorkerDeps): Started =>
	'branch' in order
		? startOnBranch(source, agent, order, deps)
		: startNamed({ role: 'worker', source, command: commandOf(source), prompt: (task, words) => namedWorkerPrompt(agent.name, source, task, words) }, agent, order, deps);

/** A worktree by its folder and the one it lies in, for the text of a thread: a thread goes to the other machines, and the whole path holds on this one alone. */
const worktreeWords = (path: string): string => join(basename(dirname(path)), basename(path));

/** Refuses a thread that no worker may start for; gives what is known of a session on another machine that has the receiver's side, and whether `taker`, the session that gives the work, has that side from now on, since the thread goes on here. */
export function checkThreadStart(thread: Thread, order: WorkerOrder, taker: HostSession | undefined, deps: WorkerDeps): { notes: string[]; moves: boolean } {
	if (thread.status !== 'taken' && thread.status !== 'answered') {
		throw new KalfaError(`'${thread.id}' is ${thread.status}; a worker starts for a thread that is taken or answered${thread.status === 'open' ? ` (kalfa agents request take ${thread.id} first)` : ''}`);
	}
	const held = sideHeldBy(thread, 'receiver', deps.env);
	if (held && !taker) throw new KalfaError(`run it in a session of ${deps.host.name}: the result of the worker's Task is for the session that has the thread`);
	const form = 'branch' in order ? `--branch ${order.branch}` : `--name ${order.name}`;
	const notes = held ? goOnHere(heldThread(thread, held, `${commandOf({ thread: thread.id })} ${form} --here, with the goal and --done-when of the work`), deps.here, deps.env) : [];
	return { notes, moves: !!held };
}

/** Starts a worker for a taken thread; returns the note of the start too, for the thread. */
export async function startThreadWorker(thread: Thread, agent: Agent, order: WorkerOrder, deps: WorkerDeps): Promise<{ started: Started; note: string }> {
	const source = { thread: thread.id };
	const started = await startOnce('worker', source, agent, order, deps, (host) => startWorker(source, agent, order, { ...deps, host }));
	const { session, task, dir } = started;
	const { goal, 'done-when': doneWhen } = readRecord(dir, task, deps.env)!.header;
	const where = 'branch' in order ? `worktree ${worktreeWords(dir)}, branch ${order.branch}` : 'in its main checkout, with no branch: it changes no file there';
	const note = [`Worker session ${session} on Task ${task}: ${goal}`, `Done when: ${doneWhen}`, `Repository ${agent.store}, ${where}.`].join('\n');
	return { started, note };
}

/** Whether the Task's work is done: its finish line holds. */
export const isDone = (record: TaskRecord): boolean => verdictOf(record) === 'holds';

/** What the close leaves for others: the Notes of the next steps, and what nobody checked; nothing where it gave neither. */
function leftLines(record: TaskRecord): string[] {
	const [cards, notChecked] = [nextCardsOf(record), notCheckedOf(record)];
	return [...(cards ? [`Next steps, as Notes: ${cards.join(', ')} (kalfa planner note show <id>)`] : []), ...(notChecked ? [`Not checked: ${oneLine(notChecked, ANSWER_MAX)}`] : [])];
}

/** The note a worker's Task close writes in its thread: the Task's result. */
export function closeNote(record: TaskRecord, root: string): string {
	const part = (name: string) => record.close?.get(name);
	return [
		`Task ${record.id} closed by its worker, in ${worktreeWords(root)}.`,
		...(part(DONE_WHEN_PART) ? [`Done when: ${part(DONE_WHEN_PART)}`] : []),
		...(part('Done') ? [`Done: ${part('Done')}`] : []),
		...(part('Next') ? [`Next: ${part('Next')}`] : []),
		...leftLines(record),
	].join('\n');
}

/** The nudge of a worker's Task close: to the session that took the thread, else its request session, else a new one. */
export function closeNudge(thread: Thread, record: TaskRecord, root: string): Nudge {
	const answer = `kalfa agents request answer ${thread.id}`;
	const next =
		thread.status === 'answered'
			? ` and check it. The thread is answered already: answer it again (${answer}) only where the result changes the answer or adds to it, else do nothing more.`
			: `, check it, then answer the thread with its proof (${answer}), or give what is left to another worker.`;
	return nudgeTo(thread, 'receiver', `kalfa request ${thread.id}: the worker's Task ${record.id} closed (Done when ${verdictOf(record)}). Read its result (kalfa agents request show ${thread.id}; kalfa planner task show --brief --task ${record.id} in ${root})${next}`);
}

/** The prompt that tells a starting session the user does not talk to, an orchestrator or a worker that leads, of its worker's result. */
export const resultPrompt = (record: TaskRecord, root: string): string =>
	`kalfa worker result: Task ${record.id} closed (Done when ${verdictWords(record)}): ${oneLine(record.header.goal, GOAL_MAX)}. Read its result (kalfa planner task show --brief --task ${record.id} in ${root}), check its proof, then go on with the parts that waited for it, or give what is left to another worker.`;

/** The most characters of a goal and of a finish line's answer in a result; the Task Record holds the rest. */
const GOAL_MAX = 200;
const ANSWER_MAX = 300;

/** Who did the Task. */
const doerOf = (record: TaskRecord, host: AgentHost | undefined, env: NodeJS.ProcessEnv): TaskRole => roleOfTask(record, env, () => host) ?? (record.header.parts ? 'orchestrator' : 'worker');

/** How the session that started the worker or orchestrator reads a closed Task. The command names the main checkout, which holds the record, since the worktree can be gone by then. */
export function resultOf(record: TaskRecord, root: string, host: AgentHost | undefined, env: NodeJS.ProcessEnv): { text: string; line: string } {
	const goal = oneLine(record.header.goal, GOAL_MAX);
	const show = `kalfa planner task show --brief --task ${record.id}, in ${mainCheckout(root)}`;
	return {
		text: [`Task ${record.id} closed by its ${doerOf(record, host, env)}: ${goal}`, `  Done when: ${oneLine(record.close?.get(DONE_WHEN_PART) ?? 'not answered', ANSWER_MAX)}`, ...leftLines(record).map((line) => `  ${line}`), `  Its record: ${show}`].join('\n'),
		line: `Task ${record.id} closed, Done when ${verdictWords(record)}: ${goal}`,
	};
}

/** The project key of the repository of a Task, the main checkout's for one in a worktree; none where the repository gives none, which only one with its records still in the checkout can. */
function repositoryOf(root: string, env: NodeJS.ProcessEnv): string | undefined {
	try {
		return taskProject(root, env);
	} catch (error) {
		if (error instanceof KalfaError) return undefined;
		throw error;
	}
}

/**
 * Reports the closed Task of a worker or an orchestrator to the session that started it, or to the
 * Agent's main sessions when that one has ended or none is given (the work of a done thread): the
 * result is left there for the user's next prompt (results.ts); a starting session the user does
 * not talk to goes on by itself, so it gets a prompt.
 * Returns whether the result is where its session finds it, and the line that
 * says so; nothing when the session that closes the Task, the one of `env`, would get its own result.
 * A starting session on another machine finds it in the Task Record and gets nothing from here.
 */
export function reportResult(record: TaskRecord, starter: HostSession | undefined, agent: string, root: string, host: AgentHost | undefined, env: NodeJS.ProcessEnv): { reached: boolean; line: string } | undefined {
	if (isElsewhere(starter, env)) return { reached: false, line: `the result of Task ${record.id} is for ${sessionWords(starter)}, another machine, and nothing is sent there from here; its Task Record holds it` };
	const receiver = receiverOf(starter, agent, host, env);
	if (isActor(receiver, hostSessionOf(env), host, env)) return undefined;
	try {
		const goesOn = receiver.sessions.find((session) => takesPrompts(session, env));
		if (host && goesOn) {
			host.prompt(goesOn.id, resultPrompt(record, root));
			return { reached: true, line: `told session ${goesOn.id}, which started this work, of the result` };
		}
		return { reached: true, line: `the result of Task ${record.id} waits for ${leaveFor({ asked: starter, agent, repository: repositoryOf(root, env), ...resultOf(record, root, host, env) }, receiver, host, env)}` };
	} catch (error) {
		return { reached: false, line: `the result of Task ${record.id} reached no session (${(error as Error).message}); its Task Record holds it` };
	}
}

/** What the user reads of the closed Task beside its session: the proof, or the goal where the close gave none; and for one that does not hold, that first. */
function endLine(record: TaskRecord): string {
	const said = reasonOf(record) || record.header.goal;
	return oneLine(isDone(record) ? said : `Done when ${verdictWords(record)}: ${said}`, ANSWER_MAX);
}

/** Tells the host that the work of the own session of a worker or an orchestrator is over with its Task `record`; it does not end before its turn has, so the Cleanup of the Task still runs in it. Nothing is said of a session that stays open as before. */
export function endOwnSession(role: Role, record: TaskRecord, session: HostSession | undefined, host: AgentHost | undefined): string | undefined {
	if (!host || session?.host !== host.name) return undefined;
	try {
		if (!endSession(host, session.id, { task: record.id, text: endLine(record) }, isDone(record))) return undefined;
		return `Do the Cleanup of the Task in this turn, and start no new work. This ${role} session ends by itself, at the latest once the user has seen the result.`;
	} catch (error) {
		return `this ${role} session stays open: ${(error as Error).message}`;
	}
}
