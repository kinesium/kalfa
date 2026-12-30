// The start of a Task from a Note that has the user's yes (`--note`, ADR 0005
// and 0006): the mark autonomous, or the state ready, which makes a guided Task.
// The goal, the finish line, the kind and the mode come from the Note, so an
// agent gives none of that yes itself. The Note is tied to the Task in the step
// that makes the Task, under the lock of its home, so two starts at once make one
// Task and a yes that was taken back meanwhile starts nothing. The Note stays
// where it is: its `task` says that it has begun.
//
// The user can move a card with a title alone to Ready. Its Task starts with
// what there is, and its owner writes the rest. One whose Task has ended starts a
// new one once the user moved it to Ready again after that end.
//
// A Note whose Task has ended goes on by the user's reply to that Task, and
// by nothing else: the new Task names the earlier one, and takes its place in the
// Note, so one reply starts one Task and no time is compared. A Change begins at
// origin's default branch, an answer to a stopped Task at the commit that its
// work ended with. For an undo the goal is kalfa's own, since the one in the Note
// says what to build.
import { existsSync } from 'node:fs';
import { type Agent, closedToAutonomous, ownersOf, readRegistry } from '../../src/core/agents.ts';
import { Refusal, type InTheWay } from '../../src/cli/refusal.ts';
import { KalfaError } from '../../src/core/errors.ts';
import { sessionHere } from '../../src/core/host-session.ts';
import { readLine } from '../../src/core/line-of-work.ts';
import { thisMachine } from '../../src/core/machine-name.ts';
import { withHomeLock } from '../../src/core/memory/home-lock.ts';
import { projectLayerOfKey } from '../../src/core/memory/home.ts';
import { homeOfKey, type Place, placeOf } from '../../src/core/memory/homes.ts';
import { isClosed, type Note } from '../../src/core/planner/note.ts';
import { type Kept, projectOf, scanNotes } from '../../src/core/planner/note-files.ts';
import { everyPlace } from '../../src/core/planner/note-places.ts';
import { applyChanges } from '../../src/core/planner/note-store.ts';
import { newestReply, type Reply, replyIn, waitingReply } from '../../src/core/planner/reply.ts';
import { mainCheckout } from '../../src/core/private-dir.ts';
import { samePath } from '../../src/core/same-path.ts';
import { type After, afterOf, type Earlier, earlierFrom, earlierTasks, endedAt, endOf, isAfter, workAt } from '../../src/core/task-after.ts';
import { taskBranches, type TaskRecord } from '../../src/core/task-record.ts';
import { liveAndArchivedRecords, liveOrArchivedRecord, liveOrArchivedRecordOf } from '../../src/core/task-store.ts';
import { AUTONOMOUS } from '../../src/core/work-mode.ts';
import { commitHere, type GitRun } from '../../src/core/worktree.ts';
import type { StartReason } from './json.ts';
import type { Card, StartDeps, Started, Work } from './start.ts';

interface Reader {
	agent: Agent;
	env: NodeJS.ProcessEnv;
	/** Where the session that starts the work stands between the Memory homes. */
	place: Place;
	/** The main checkout of the Agent's repository. */
	main: string;
	/** The Task that the Note is to become. */
	task: string;
	/** Whether that gets a branch, and the start of it that the command line names. */
	onBranch: boolean;
	base?: string;
	git?: GitRun;
	/** The Task that the card had before the one of a start that was cut off between the tie and the Task. */
	cardBefore?: string;
}

/** A reason that this start has, so that a program can read why nothing started. */
const refusal = (reason: Why['reason'], message: string, inTheWay?: InTheWay): Refusal => new Refusal(reason, message, inTheWay);

/** Why a Note starts nothing now. */
interface Why extends InTheWay {
	reason: StartReason | 'other';
	why: string;
}

const isWhy = (value: object): value is Why => 'why' in value;

/** The work of a Note; a base only where its Task has a branch. */
export type NoteWork = Work & { base?: string };

/** The Note `id`, where a session at `place` finds it; `store` tells two of one id apart. */
export function noteOf(id: string, { env, place, store }: Pick<Reader, 'env' | 'place'> & { store?: string }): Kept<Note> {
	const { notes, faults } = scanNotes(everyPlace(env, place));
	const fault = faults.find((one) => one.id === id);
	if (fault) throw new KalfaError(`${id} cannot be read: ${fault.why}`);
	const found = notes.filter(({ value }) => value.id === id);
	const [note, another] = found.length > 1 && store !== undefined ? found.filter((one) => projectOf(one) === store) : found;
	if (another) throw new KalfaError(`${id} is in several places here (kalfa planner note list --all)`);
	if (!note) throw refusal('unknown-note', `no Note ${id} here (kalfa planner note list --all)`);
	return note;
}

/** The Agent that owns the project of the Note `id`, and where its sessions stand between the Memory homes: for a start by the session host itself, which is no session of an Agent. */
export function ownerOfNote(id: string, env: NodeJS.ProcessEnv): { agent: Agent; place: Place } {
	const kept = noteOf(id, { env, place: placeOf(env, undefined) });
	const key = projectOf(kept);
	if (isClosed(kept.value.state)) throw refusal('closed', `${id}: it is ${kept.value.state}, so nothing starts from it`);
	if (key === undefined) throw refusal('no-project', `${id}: it is of no project, so no Agent starts its work; give it one first (kalfa planner note change ${id})`);
	const place = placeOf(env, key);
	const [agent, another] = ownersOf(readRegistry(homeOfKey(env, key)), key);
	if (!agent || another) throw refusal('no-agent', `${id}: ${another ? 'more than one Agent owns' : 'no Agent owns'} ${key}, so none starts its work (kalfa agents list)`);
	if (!place.reads.includes(kept.place.home)) throw new KalfaError(`${id}: it lies in the Local home and its project ${key} is a Shared one, whose sessions read nothing there (ADR 0004); the user moves it to its project`);
	return { agent, place };
}

/** Whether the user moved it to Ready, which is their yes to guided work. */
const isReady = ({ mode, state }: Note): boolean => !mode && state === 'ready';

/** Why no session starts on the Note now, whatever Task it is to become; none when one may. */
function refusedNote(kept: Kept<Note>, { agent, env }: Reader): Why | undefined {
	const { mode, state, ready } = kept.value;
	const key = projectOf(kept);
	const here = thisMachine(env);
	if (isClosed(state)) return { reason: 'closed', why: `only a Note in the inbox or in Ready starts, and this one is ${state}` };
	if (!mode && !isReady(kept.value)) return { reason: 'not-ready', why: 'it is not marked as autonomous and not in Ready, and the user alone does either; other guided work starts with a goal and --done-when' };
	if (key === undefined) return { reason: 'no-project', why: `it is of no project, and a session of Agent ${agent.name} starts the work of ${agent.store ?? 'its own repository'} alone` };
	if (key !== agent.store) return { reason: 'other', why: `it is of ${key}, and a session of Agent ${agent.name} starts the work of ${agent.store ?? 'its own repository'} alone` };
	const closed = mode && closedToAutonomous(readRegistry(homeOfKey(env, key)), key);
	if (closed) return { reason: 'project-closed', why: closed };
	const { machine } = (mode ?? ready)!;
	if (machine === undefined || machine === here) return undefined;
	return { reason: 'other-machine', why: `${mode ? `it was marked on ${machine}` : `the user moved it to Ready on ${machine}`}, which is the machine that starts it; to start it on ${here ?? 'this one'}, the user ${mode ? 'marks it here' : 'moves it to Ready here'}` };
}

type TaskOfNote = NonNullable<Note['task']>;

const hasTask = ({ id, key }: TaskOfNote, more = '', reason: StartReason = 'has-task'): Why => ({ reason, why: `it has a Task already: ${id}${key ? ` (${key})` : ''}${more}`, task: id });

/** The Task that this reply has started; none while it waits. */
const startedBy = (reply: Reply, { main, env }: Reader): TaskRecord | undefined => liveAndArchivedRecords(main, env).find((record) => isAfter(record, reply));

/** The Tasks whose work a reply that undoes takes back: those of the card, but for one that began to take it back itself. */
const builtBy = (before: TaskRecord, read: (id: string) => TaskRecord | undefined): string[] => [{ id: before.id, record: before }, ...earlierTasks(before, read)].filter(({ record }) => !record || !afterOf(record)?.undoes).map(({ id }) => id);

/** What the next Task of the card gets from the reply to the Task `before`. */
function afterFrom(before: TaskRecord, { is, text, written }: Reply, read: (id: string) => TaskRecord | undefined): After {
	const { header } = before;
	const end = endOf(before);
	const [branch] = taskBranches(header);
	const undoes = is === 'undo' ? builtBy(before, read) : end.is === 'done' ? undefined : afterOf(before)?.undoes;
	return {
		task: before.id,
		end,
		closedAt: header['closed-at'] ?? header.closed ?? header.started,
		...(is === 'go-on' && end.is === 'stopped' && branch !== undefined && { branch }),
		reply: { is, ...(text && { text }), written },
		...(undoes && { undoes }),
	};
}

/** How the Note becomes the Task: anew, or after an earlier one. `runsAgain` where a start that the session host refused has made the Task already. */
interface Begin {
	after?: After;
	/** The Task that a card in Ready had before. */
	earlier?: Earlier;
	runsAgain?: true;
}

const takenBy = (task: string): Why => ({ reason: 'name-taken', why: `Task '${task}' exists and is of other work; give another --branch or --name` });

/** The record of the Task that the Note names, also of another project; none where it is not on this machine. */
const recordOf = ({ id, key }: TaskOfNote, { main, env }: Reader): TaskRecord | undefined => (key === undefined ? liveOrArchivedRecord(main, id, env) : liveOrArchivedRecordOf(projectLayerOfKey(homeOfKey(env, key), key), id));

/** How a Note in Ready becomes the Task of this start; the reason where it does not. A move to Ready after the end of its Task is a new yes. */
function beginReady({ value: { task: has, ready } }: Kept<Note>, reader: Reader): Begin | Why {
	const { main, task, env, cardBefore } = reader;
	const own = liveOrArchivedRecord(main, task, env);
	if (!has) return own ? takenBy(task) : {};
	const isTied = has.id === task && has.key === undefined;
	if (isTied && !own) {
		const before = cardBefore === undefined ? undefined : liveOrArchivedRecord(main, cardBefore, env);
		return before ? { earlier: earlierFrom(before) } : {};
	}
	const before = isTied ? own : recordOf(has, reader);
	if (!before) return hasTask(has, ', which is not on this machine (kalfa sync now)');
	if (before.header.status === 'open') return isTied ? { runsAgain: true } : hasTask(has);
	if (Date.parse(ready!.at) <= Date.parse(endedAt(before.header))) return hasTask(has, ', which has ended; it goes on only after the user moves the card to Ready again', 'ended');
	if (isTied) return { reason: 'name-taken', why: `its Task '${task}' has ended, and the next one needs a name of its own; give another --branch or --name` };
	return own ? takenBy(task) : { earlier: earlierFrom(before) };
}

/** How a marked Note becomes the Task of this start; the reason where it does not. */
function beginMarked({ value: { task: has, words, ...note } }: Kept<Note>, reader: Reader): Begin | Why {
	const { main, task, env } = reader;
	const read = (id: string) => liveOrArchivedRecord(main, id, env);
	const own = read(task);
	if (!has) return own ? takenBy(task) : {};
	const isTied = has.id === task && has.key === undefined;
	if (isTied && own?.header.status === 'open' && own.header.mode) return { after: afterOf(own), runsAgain: true };
	if (isTied && !own) {
		// A start that was cut short before it made the Task: the newest reply still names the one before, unless that has gone on.
		const reply = newestReply(words);
		const before = reply && reply.task !== task && !startedBy(reply, reader) ? read(reply.task) : undefined;
		return before?.header.status === 'closed' ? { after: afterFrom(before, reply!, read) } : {};
	}
	const before = has.key === undefined ? read(has.id) : undefined;
	const reply = waitingReply({ ...note, task: has, words });
	if (before?.header.status === 'open') return hasTask(has);
	if (!reply) return before ? hasTask(has, ", which has ended; it goes on only after the user's reply", 'ended') : hasTask(has);
	if (!before) return { reason: 'has-task', why: `its Task ${has.id} is not on this machine (kalfa sync now)`, task: has.id };
	const next = startedBy(reply, reader);
	if (next) return hasTask({ id: next.id }, `, which the user's reply to Task ${has.id} has started`);
	return own ? takenBy(task) : { after: afterFrom(before, reply, read) };
}

const namesOf = (tasks: readonly string[]): string => `${tasks.length === 1 ? 'its Task' : 'its Tasks'} ${tasks.join(', ')}`;

/** The work that takes back what a card merged. */
const undoWork = (tasks: readonly string[]): Pick<Work, 'goal' | 'doneWhen'> & Required<Pick<Work, 'kind'>> => ({
	goal: `Undo the work of this card: take back by a pull request what ${namesOf(tasks)} merged, close the pull requests of it that are open, and build nothing in its place.`,
	doneWhen: `Nothing that ${namesOf(tasks)} merged is on the default branch any more, by a merged pull request with its checks green where there was something to take back, and no pull request of that work is open.`,
	kind: 'small',
});

const onOneLine = (text = ''): string => text.replace(/\s+/g, ' ').trim();

/** The parts of the work that nobody wrote in the Note. */
const missingIn = ({ goal, doneWhen, kind }: Note): string[] => [...(goal ? [] : ['goal']), ...(doneWhen ? [] : ['Done when']), ...(kind ? [] : ['kind of work'])];

/** The work in the Note. Of one in Ready it can be a title or the user's words alone; else it is refused when a part of it is not written yet. */
function workIn(note: Note): Pick<Work, 'goal' | 'doneWhen' | 'kind'> {
	const { id, title, words, goal, doneWhen, kind } = note;
	const missing = missingIn(note);
	if (missing.length && !isReady(note)) throw refusal('incomplete', `${id}: it cannot start before it has ${missing.map((part) => `a ${part}`).join(' and ')} (kalfa planner note change ${id})`);
	const said = words?.find((one) => !replyIn(one))?.text;
	return { goal: onOneLine(goal ?? title ?? said) || `The work of Note ${id}`, doneWhen: onOneLine(doneWhen), kind };
}

const TEXTS = ['title', 'words', 'body', 'goal', 'doneWhen', 'kind'] as const;

/** What names the user's yes and the text it was given to: a change of it while a session is made ready starts nothing. */
const yesOf = (note: Note): string => (note.mode ? note.mode.changed : JSON.stringify([note.ready, ...TEXTS.map((part) => note[part])]));

/** The commit at which the branch of the new Task begins, where it goes on from the work of a stopped one; the reason where that is not here. */
function baseOf({ task, branch }: After, { main, env, base, git }: Reader): { commit: string } | { why: string } {
	if (base !== undefined) return { why: `it goes on from the work of its Task ${task}, on branch ${branch}, so leave --base out` };
	const before = liveOrArchivedRecord(main, task, env);
	const at = before && workAt(before);
	// The close of an older kalfa says no commit.
	const commit = commitHere(main, at ? [at.commit] : [`refs/heads/${branch}`, `refs/remotes/origin/${branch}`], git);
	if (commit) return { commit };
	const machine = at?.machine ?? before?.sections.at(-1)?.machine;
	const lies = `the work of its Task ${task} lies on branch ${branch}`;
	if (machine === thisMachine(env)) return { why: `${lies}, and its commit ${at?.commit.slice(0, 12) ?? ''} is on this machine no more, nor on origin: it can only be undone, or go on in guided work`.replace('  ', ' ') };
	return { why: `${lies} on ${machine ?? 'another machine'}, and it is not here: push that branch there, or have the user reply on ${machine ?? 'that machine'}` };
}

/** The work of the Note `id` for a session of `agent`; refused, with nothing started, when the Note may not start one. */
export function workOfNote(id: string, reader: Reader): NoteWork {
	const { agent, env, place, task } = reader;
	const refuse = ({ reason, why, ...inTheWay }: Why): never => {
		throw refusal(reason, `${id}: ${why}`, inTheWay);
	};
	const read = (): { kept: Kept<Note> } & Begin => {
		const kept = noteOf(id, { env, place, store: agent.store });
		const begin = refusedNote(kept, reader) ?? (isReady(kept.value) ? beginReady : beginMarked)(kept, reader);
		return isWhy(begin) ? refuse(begin) : { kept, ...begin };
	};
	const { kept: seen, after, earlier, runsAgain } = read();
	const work = after?.undoes ? undoWork(after.undoes) : workIn(seen.value);
	const base = after?.branch && reader.onBranch && !runsAgain ? baseOf(after, reader) : { commit: reader.base };
	if ('why' in base) return refuse({ reason: 'work-not-here', why: base.why });
	const card: Card = {
		id,
		...(isReady(seen.value) && { ready: { missing: missingIn(seen.value) } }),
		claim: (make) =>
			withHomeLock(seen.place.home, () => {
				const { kept } = read();
				if (yesOf(kept.value) !== yesOf(seen.value)) refuse({ reason: 'changed', why: 'it changed while its session was made ready, so nothing was started; run the command again when it may start' });
				if (kept.value.task?.id !== task) {
					const outcome = applyChanges({ env, here: place, operator: false, first: [kept.place] }, [{ change: id, base: kept.version, set: { task: { id: task } } }]);
					if ('conflicts' in outcome) refuse({ reason: 'changed', why: 'it changed in this moment, so nothing was started; run the command again' });
				}
				return make();
			}),
	};
	return { ...work, mode: card.ready ? undefined : AUTONOMOUS, card, after, earlier, ...(base.commit !== undefined && { base: base.commit }) };
}

/** Ends the session of the Task that this work goes on from, once its turn has ended: the user has answered its report, so nothing of it is left to see, and a plain close does. Where the start of the next card tells the host that itself, a session that sleeps is not among those listed here. Its worktree stays. Gives the line that says so. */
export function endEarlierSession({ after }: Work, { dir }: Pick<Started, 'dir'>, { host, env }: Pick<StartDeps, 'host' | 'env'>): string | undefined {
	if (!after || after.end.is === 'done') return undefined;
	const main = mainCheckout(dir);
	const session = host.sessions().find(({ id, role }) => {
		const line = role === 'worker' || role === 'orchestrator' ? readLine(env, sessionHere(host.name, id, env)) : undefined;
		return line?.task === after.task && existsSync(line.repo) && samePath(mainCheckout(line.repo), main);
	});
	if (!session) return undefined;
	try {
		host.closeWhenIdle(session.id);
		return `Session ${session.id} of Task ${after.task} closes once its turn has ended; its worktree stays.`;
	} catch (error) {
		return `Session ${session.id} of Task ${after.task} stays open: ${(error as Error).message}`;
	}
}
