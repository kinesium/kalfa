// The start of an autonomous Task from the Note that the Operator marked
// (`--note`, ADR 0005 and 0006). The goal, the finish line, the kind and the mode
// come from the Note, so an agent gives none of the Operator's yes itself. The
// Note is tied to the Task in the step that makes the Task, under the lock of its
// home, so two starts at once make one Task and a mark that was taken back
// meanwhile starts nothing. The Note stays in the inbox: its `task` says that it
// has begun.
//
// A Note whose Task has ended goes on by the Operator's reply to that Task, and
// by nothing else: the new Task names the earlier one, and takes its place in the
// Note, so one reply starts one Task and no time is compared. A Change begins at
// origin's default branch, an answer to a stopped Task at the commit that its
// work ended with. For an undo the goal is kalfa's own, since the one in the Note
// says what to build.
import { existsSync } from 'node:fs';
import { type Agent, closedToAutonomous, readRegistry } from '../../src/core/agents.ts';
import { KalfaError } from '../../src/core/errors.ts';
import { sessionHere } from '../../src/core/host-session.ts';
import { readLine } from '../../src/core/line-of-work.ts';
import { thisMachine } from '../../src/core/machine-name.ts';
import { withHomeLock } from '../../src/core/memory/home-lock.ts';
import { homeOfKey, type Place } from '../../src/core/memory/homes.ts';
import { isClosed, type Note } from '../../src/core/planner/note.ts';
import { type Kept, projectOf, scanNotes } from '../../src/core/planner/note-files.ts';
import { everyPlace } from '../../src/core/planner/note-places.ts';
import { applyChanges } from '../../src/core/planner/note-store.ts';
import { newestReply, type Reply, waitingReply } from '../../src/core/planner/reply.ts';
import { mainCheckout } from '../../src/core/private-dir.ts';
import { samePath } from '../../src/core/same-path.ts';
import { type After, afterOf, earlierTasks, endOf, isAfter, workAt } from '../../src/core/task-after.ts';
import type { TaskRecord } from '../../src/core/task-record.ts';
import { liveAndArchivedRecords, liveOrArchivedRecord } from '../../src/core/task-store.ts';
import { AUTONOMOUS } from '../../src/core/work-mode.ts';
import { commitHere, type GitRun } from '../../src/core/worktree.ts';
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
}

/** The work of a Note; a base only where its Task has a branch. */
export type NoteWork = Work & { base?: string };

function noteOf(id: string, { agent, env, place }: Reader): Kept<Note> {
	const { notes, faults } = scanNotes(everyPlace(env, place));
	const fault = faults.find((one) => one.id === id);
	if (fault) throw new KalfaError(`${id} cannot be read: ${fault.why}`);
	const found = notes.filter(({ value }) => value.id === id);
	const [note, another] = found.length > 1 ? found.filter((one) => projectOf(one) === agent.store) : found;
	if (!note || another) throw new KalfaError(`${another ? `${id} is in several places` : `no Note ${id}`} here (kalfa planner note list --all)`);
	return note;
}

/** Why no session starts on the Note now, whatever Task it is to become; none when one may. */
function refusedNote(kept: Kept<Note>, { agent, env }: Reader): string | undefined {
	const { mode, state } = kept.value;
	const key = projectOf(kept);
	const here = thisMachine(env);
	if (!mode) return 'it is not marked as autonomous, which the Operator alone does; guided work starts with a goal and --done-when';
	if (isClosed(state)) return `only a Note in the inbox starts, and this one is ${state}`;
	if (key === undefined || key !== agent.store) return `it is of ${key ?? 'no project'}, and a session of Agent ${agent.name} starts the work of ${agent.store ?? 'its own repository'} alone`;
	const closed = closedToAutonomous(readRegistry(homeOfKey(env, key)), key);
	if (closed) return closed;
	if (mode.machine !== undefined && mode.machine !== here) return `it was marked on ${mode.machine}, which is the machine that starts it; to start it on ${here ?? 'this one'}, the Operator marks it here`;
	return undefined;
}

type TaskOfNote = NonNullable<Note['task']>;

const hasTask = ({ id, key }: TaskOfNote, more = ''): string => `it has a Task already: ${id}${key ? ` (${key})` : ''}${more}`;

/** The Task that this reply has started; none while it waits. */
const startedBy = (reply: Reply, { main, env }: Reader): TaskRecord | undefined => liveAndArchivedRecords(main, env).find((record) => isAfter(record, reply));

/** The Tasks whose work a reply that undoes takes back: those of the card, but for one that began to take it back itself. */
const builtBy = (before: TaskRecord, read: (id: string) => TaskRecord | undefined): string[] => [{ id: before.id, record: before }, ...earlierTasks(before, read)].filter(({ record }) => !record || !afterOf(record)?.undoes).map(({ id }) => id);

/** What the next Task of the card gets from the reply to the Task `before`. */
function afterFrom(before: TaskRecord, { is, text, written }: Reply, read: (id: string) => TaskRecord | undefined): After {
	const { header } = before;
	const end = endOf(before);
	const undoes = is === 'undo' ? builtBy(before, read) : end.is === 'done' ? undefined : afterOf(before)?.undoes;
	return {
		task: before.id,
		end,
		closedAt: header['closed-at'] ?? header.closed ?? header.started,
		...(is === 'go-on' && end.is === 'stopped' && header.branch !== undefined && { branch: header.branch }),
		reply: { is, ...(text && { text }), written },
		...(undoes && { undoes }),
	};
}

/** How the Note becomes the Task: anew, or after an earlier one. `runsAgain` where a start that the session host refused has made the Task already. */
interface Begin {
	after?: After;
	runsAgain?: true;
}

/** How the Note becomes the Task of this start; the reason where it does not. */
function beginOf({ value: { task: has, words, ...note } }: Kept<Note>, reader: Reader): Begin | string {
	const { main, task, env } = reader;
	const read = (id: string) => liveOrArchivedRecord(main, id, env);
	const own = read(task);
	const taken = `Task '${task}' exists and is of other work; give another --branch or --name`;
	if (!has) return own ? taken : {};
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
	if (!reply) return hasTask(has, before && ", which has ended; it goes on only after the Operator's reply");
	if (!before) return `its Task ${has.id} is not on this machine (kalfa sync now)`;
	const next = startedBy(reply, reader);
	if (next) return hasTask({ id: next.id }, `, which the Operator's reply to Task ${has.id} has started`);
	return own ? taken : { after: afterFrom(before, reply, read) };
}

const namesOf = (tasks: readonly string[]): string => `${tasks.length === 1 ? 'its Task' : 'its Tasks'} ${tasks.join(', ')}`;

/** The work that takes back what a card merged. */
const undoWork = (tasks: readonly string[]): Pick<Work, 'goal' | 'doneWhen'> & Required<Pick<Work, 'kind'>> => ({
	goal: `Undo the work of this card: take back by a pull request what ${namesOf(tasks)} merged, close the pull requests of it that are open, and build nothing in its place.`,
	doneWhen: `Nothing that ${namesOf(tasks)} merged is on the default branch any more, by a merged pull request with its checks green where there was something to take back, and no pull request of that work is open.`,
	kind: 'small',
});

const onOneLine = (text = ''): string => text.replace(/\s+/g, ' ').trim();

/** The work in the Note; refused when a part of it is not written yet. */
function workIn({ id, goal, doneWhen, kind }: Note): ReturnType<typeof undoWork> {
	const missing = [...(goal ? [] : ['a goal']), ...(doneWhen ? [] : ['a Done when']), ...(kind ? [] : ['a kind of work'])];
	if (!kind || missing.length) throw new KalfaError(`${id}: it cannot start before it has ${missing.join(' and ')} (kalfa planner note change ${id})`);
	return { goal: onOneLine(goal), doneWhen: onOneLine(doneWhen), kind };
}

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
	return { why: `${lies} on ${machine ?? 'another machine'}, and it is not here: push that branch there, or have the Operator reply on ${machine ?? 'that machine'}` };
}

/** The work of the Note `id` for a session of `agent`; refused, with nothing started, when the Note may not start one. */
export function workOfNote(id: string, reader: Reader): NoteWork {
	const { env, place, main, task } = reader;
	const refuse = (why: string): never => {
		throw new KalfaError(`${id}: ${why}`);
	};
	const read = (): { kept: Kept<Note> } & Begin => {
		const kept = noteOf(id, reader);
		const why = refusedNote(kept, reader);
		const begin = why ?? beginOf(kept, reader);
		return typeof begin === 'string' ? refuse(begin) : { kept, ...begin };
	};
	const { kept: seen, after, runsAgain } = read();
	const work = after?.undoes ? undoWork(after.undoes) : workIn(seen.value);
	const base = after?.branch && reader.onBranch && !runsAgain ? baseOf(after, reader) : { commit: reader.base };
	if ('why' in base) return refuse(base.why);
	const card: Card = {
		id,
		claim: (make) =>
			withHomeLock(seen.place.home, () => {
				const { kept } = read();
				if (kept.value.mode!.changed !== seen.value.mode!.changed) refuse('it changed while its session was made ready, so nothing was started; run the command again when it may start');
				if (kept.value.task?.id !== task) {
					const outcome = applyChanges({ env, here: place, operator: false, first: [kept.place] }, [{ change: id, base: kept.version, set: { task: { id: task } } }]);
					if ('conflicts' in outcome) refuse('it changed in this moment, so nothing was started; run the command again');
				}
				return make();
			}),
	};
	return { ...work, mode: AUTONOMOUS, card, after, ...(base.commit !== undefined && { base: base.commit }) };
}

/** Ends the session of the Task that this work goes on from, once its turn has ended: one that did not reach its finish line stays open to be looked at, and the Operator has answered it. Its worktree stays. Gives the line that says so. */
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
