// The guided Task of a Note (`kalfa planner task start --note`, ADR 0006): the
// Note names the Task from the step that makes it, so whoever shows both, on any
// harness, shows one piece of work. The Note stays where it is, since its Task
// says how far the work is, and is done on the user's word: with the Task where
// they close that themselves, else once they said so to the agent. The start of an
// autonomous one is the Agents Module's (modules/agents/from-note.ts), with rights
// of its own.
import type { Io } from '../../src/cli/io.ts';
import { taskRoleOf } from '../../src/core/agents.ts';
import { cutText } from '../../src/core/cut-text.ts';
import { KalfaError } from '../../src/core/errors.ts';
import { withHomeLock } from '../../src/core/memory/home-lock.ts';
import { projectLayerOfKey } from '../../src/core/memory/home.ts';
import { homeOfKey, type Place, placeOf } from '../../src/core/memory/homes.ts';
import { isClosed, nameOfNote, type Note } from '../../src/core/planner/note.ts';
import type { NoteSet } from '../../src/core/planner/note-changes.ts';
import { type Kept, notesRefused, projectOf, scanNotes } from '../../src/core/planner/note-files.ts';
import { everyPlace, placesOfProject } from '../../src/core/planner/note-places.ts';
import { applyChanges } from '../../src/core/planner/note-store.ts';
import { replyIn } from '../../src/core/planner/reply.ts';
import type { Project } from '../../src/core/project.ts';
import { sessionContext } from '../../src/core/memory/session-layers.ts';
import { type Live, noLive, withPart } from '../../src/core/task-live.ts';
import { type TaskRecord, verdictOf } from '../../src/core/task-record.ts';
import { liveOrArchivedRecord, liveOrArchivedRecordOf, taskProject } from '../../src/core/task-store.ts';
import type { WorkKind } from '../../src/core/work-kind.ts';

/** The most of a Note's text that goes into its Task, whose live part loads into every session of it. */
const TEXT_MAX = 4000;

/** What the Note says of its work, for the Task that it becomes. */
export interface WorkInNote {
	goal: string;
	doneWhen?: string;
	kind?: WorkKind;
	/** What it says beside the goal. */
	live?: Live;
	/** Makes the Task `id` with `make`, and ties the Note to it in the same step. */
	becomes<T>(id: string, make: () => T): T;
}

const onOneLine = (text: string): string => text.replace(/\s+/g, ' ').trim();

function find(id: string, env: NodeJS.ProcessEnv, here: Place, key: string): Kept<Note> {
	const { notes, faults } = scanNotes(everyPlace(env, here));
	const fault = faults.find((one) => one.id === id);
	if (fault) throw new KalfaError(`${id} cannot be read: ${fault.why}`);
	const found = notes.filter(({ value }) => value.id === id);
	const [note, another] = found.length > 1 ? found.filter((one) => projectOf(one) === key) : found;
	if (!note || another) throw new KalfaError(another ? `${id} is in several places` : `no Note ${id} here (kalfa planner note list)`);
	return note;
}

/** The record of the Task that the Note names; none where the Note has no Task, or this machine has no record of it. */
export function recordOfNote(kept: Kept<Note>, project: Project | undefined, env: NodeJS.ProcessEnv): TaskRecord | undefined {
	const { task } = kept.value;
	const here = project && taskProject(project.root, env);
	const key = task?.key ?? projectOf(kept) ?? here;
	if (!task || key === undefined) return undefined;
	return project && key === here ? liveOrArchivedRecord(project.root, task.id, env) : liveOrArchivedRecordOf(projectLayerOfKey(homeOfKey(env, key), key), task.id);
}

/** Whether the user put the Note where it is themselves, so that they alone bring it back. */
const isPutOffByUser = ({ state, yours }: Note): boolean => state === 'deferred' && yours?.includes('place') === true;

/** Why no guided Task starts from the Note now; none when one may. An agent takes up neither what the user put off nor what they have a result of to look at. */
function refused(kept: Kept<Note>, project: Project, isAgent: boolean, env: NodeJS.ProcessEnv): string | undefined {
	const { id, state, mode, task } = kept.value;
	const key = taskProject(project.root, env);
	const of = projectOf(kept);
	if (of !== undefined && of !== key) return `it is of ${of}, and its Task starts there`;
	if (isClosed(state)) return `it is ${state}; to take it up again, open it first (kalfa planner note change ${id} --state inbox)`;
	if (mode) return `it is marked as autonomous, so a worker starts it (kalfa agents worker --note ${id}); for guided work take the mark away first (kalfa planner note change ${id} --mode guided)`;
	if (isAgent && isPutOffByUser(kept.value)) return 'the user put it off, so they alone bring it back: tell them its id';
	const record = recordOfNote(kept, project, env);
	if (!task || !record) return undefined;
	const where = task.key ?? of ?? key;
	const isHere = where === key;
	if (record.header.status === 'open') return `its Task ${task.id} is open already${isHere ? `; go on with it (kalfa planner task switch ${task.id})` : ` in ${where}`}`;
	if (!isAgent || verdictOf(record) === 'not met') return undefined;
	return `its Task ${task.id} has ended${isHere ? '' : ` in ${where}`}, and the result waits for the user: ask them, and when they want more, go on with that Task${isHere ? ` (kalfa planner task reopen --task ${task.id})` : ''}`;
}

/** The text of the Note that its goal does not say: the user's words, and what an agent wrote beside them. */
function textBeside({ id, words = [], body }: Note, goal: string): string | undefined {
	const own = words.filter((one) => !replyIn(one)).map(({ text }) => text.trim());
	const parts = [...own, body?.trim()].filter((part) => part && onOneLine(part) !== goal);
	if (!parts.length) return undefined;
	const text = parts.join('\n\n');
	return text.length > TEXT_MAX ? `${cutText(text, TEXT_MAX)} …\n(whole: kalfa planner note show ${id})` : text;
}

/** The work of the Note `id` for a guided Task of `project`, which an agent starts or the user; refused, with nothing written, when it may not start one. */
export function workInNote(id: string, project: Project, isAgent: boolean, env: NodeJS.ProcessEnv): WorkInNote {
	const key = taskProject(project.root, env);
	const { place: here } = sessionContext(env, project);
	const read = (): Kept<Note> => {
		const kept = find(id, env, here, key);
		const why = refused(kept, project, isAgent, env);
		if (why) throw new KalfaError(`${id}: ${why}`);
		return kept;
	};
	const { value, place } = read();
	const goal = onOneLine(value.goal ?? nameOfNote(value));
	const text = textBeside(value, goal);
	return {
		goal,
		doneWhen: value.doneWhen && onOneLine(value.doneWhen),
		kind: value.kind,
		live: text === undefined ? undefined : withPart(noLive(), 'Notes', text),
		becomes: (task, make) =>
			withHomeLock<unknown>(place.home, () => {
				const { value: now, version, place } = read();
				const operator = !isAgent && isPutOffByUser(now);
				const set: NoteSet = { task: { id: task, ...(projectOf({ value: now, place }) !== key && { key }) }, ...(now.state === 'deferred' && { state: 'inbox' }) };
				const outcome = applyChanges({ env, here, operator, first: [place] }, [{ change: id, base: version, set }]);
				if ('conflicts' in outcome) throw new KalfaError(`${id}: it changed in this moment, so nothing was started; run the command again`);
				return make();
			}) as ReturnType<typeof make>,
	};
}

/** What came of the Notes of a Task: the ids of those that changed, and of those that could not be written, with the reason. */
export interface NotesAfter {
	changed: string[];
	left: { id: string; why: string }[];
}

/** The Notes that name the Task `id` of the project `key`. Those of a home from before the Notes are booster's cards, which kalfa does not write. */
function notesNaming(id: string, key: string, env: NodeJS.ProcessEnv): Kept<Note>[] {
	const isMeant = (kept: Kept<Note>): boolean => kept.value.task?.id === id && (kept.value.task.key ?? projectOf(kept)) === key && !notesRefused(kept.place.home);
	return scanNotes(placesOfProject(env, placeOf(env, key), key)).notes.filter(isMeant);
}

/** Makes one change of each Note. The Task has changed already, so a Note that cannot be written is told and stops nothing. */
function changeEach(notes: readonly Kept<Note>[], key: string, env: NodeJS.ProcessEnv, set: NoteSet): NotesAfter {
	const after: NotesAfter = { changed: [], left: [] };
	for (const { value: { id }, version, place } of notes) {
		try {
			const outcome = applyChanges({ env, here: placeOf(env, key), operator: false, first: [place] }, [{ change: id, base: version, set }]);
			if ('conflicts' in outcome) after.left.push({ id, why: 'it changed in this moment' });
			else after.changed.push(id);
		} catch (error) {
			if (!(error instanceof KalfaError)) throw error;
			after.left.push({ id, why: error.message });
		}
	}
	return after;
}

/** Says what came of the Notes: each that changed in the words of the caller, and each that did not on stderr. */
export function tellNotes(io: Io, { changed, left }: NotesAfter, words: string): void {
	for (const id of changed) io.out(`Note ${id} ${words}`);
	for (const { id, why } of left) io.err(`kalfa: Note ${id} stays as it is: ${why}`);
}

/**
 * Whether the Task was one of a session that the user talks to. The result of a
 * worker or of an autonomous Task comes to them another way, and a screen shows
 * that it waits by a Task that has ended and a Note that has not.
 */
const isWithUser = ({ header: { mode, starter, thread } }: TaskRecord, env: NodeJS.ProcessEnv): boolean => !mode && !starter && !thread && !taskRoleOf(env);

/** What a Note says that was closed for the end of its Task. */
export const resultOf = (id: string): string => `Task ${id} closed`;

/** The open Notes of a guided Task that has ended, which are done once the user says so; none where the finish line was not met, since the work is still to be done then. */
const notesToEnd = (record: TaskRecord, key: string, env: NodeJS.ProcessEnv): Kept<Note>[] => (isWithUser(record, env) && verdictOf(record) !== 'not met' ? notesNaming(record.id, key, env).filter(({ value }) => !isClosed(value.state)) : []);

/** The ids of the Notes that wait for the user's word, now that an agent has closed their Task. */
export const waitingNotes = (record: TaskRecord, key: string, env: NodeJS.ProcessEnv): string[] => notesToEnd(record, key, env).map(({ value }) => value.id);

/** Ends the Notes of a guided Task that the user closed themselves. */
export const endNotes = (record: TaskRecord, key: string, env: NodeJS.ProcessEnv): NotesAfter => changeEach(notesToEnd(record, key, env), key, env, { state: 'done', result: resultOf(record.id) });

/** Opens the Notes again that were done with the Task, now that it goes on. */
export const reopenNotes = (id: string, key: string, env: NodeJS.ProcessEnv): NotesAfter =>
	changeEach(notesNaming(id, key, env).filter(({ value: { state, closed } }) => state === 'done' && closed?.result === resultOf(id)), key, env, { state: 'inbox' });

/** Frees the Notes of a Task that nobody meant: their work has not begun. */
export const freeNotesOf = (id: string, key: string, env: NodeJS.ProcessEnv): NotesAfter => changeEach(notesNaming(id, key, env).filter(({ value }) => !isClosed(value.state)), key, env, { task: null });
