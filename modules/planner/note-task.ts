// The guided Task of a Note (`kalfa planner task start --note`, ADR 0006): the
// Note names the Task from the step that makes it, so whoever shows both, on any
// harness, shows one piece of work. The Note stays where it is, since its Task
// says how far the work is, and ends with it. The start of an autonomous one is
// the Agents Module's (modules/agents/from-note.ts), with rights of its own.
import { taskRoleOf } from '../../src/core/agents.ts';
import { cutText } from '../../src/core/cut-text.ts';
import { KalfaError } from '../../src/core/errors.ts';
import { withHomeLock } from '../../src/core/memory/home-lock.ts';
import { projectLayerOfKey } from '../../src/core/memory/home.ts';
import { homeOfKey, type Place, placeOf } from '../../src/core/memory/homes.ts';
import { isClosed, nameOfNote, type Note } from '../../src/core/planner/note.ts';
import type { NoteSet } from '../../src/core/planner/note-changes.ts';
import { type Kept, projectOf, scanNotes } from '../../src/core/planner/note-files.ts';
import { everyPlace, placesOfProject } from '../../src/core/planner/note-places.ts';
import { applyChanges } from '../../src/core/planner/note-store.ts';
import { replyIn } from '../../src/core/planner/reply.ts';
import type { Project } from '../../src/core/project.ts';
import { sessionContext } from '../../src/core/memory/session-layers.ts';
import { type Live, noLive, withPart } from '../../src/core/task-live.ts';
import { type TaskRecord, verdictOf } from '../../src/core/task-record.ts';
import { liveOrArchivedRecordOf, taskProject } from '../../src/core/task-store.ts';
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

/** Why no guided Task starts from the Note now; none when one may. */
function refused(kept: Kept<Note>, key: string, env: NodeJS.ProcessEnv): string | undefined {
	const { id, state, mode, task } = kept.value;
	const of = projectOf(kept);
	if (of !== undefined && of !== key) return `it is of ${of}, and its Task starts there`;
	if (isClosed(state)) return `it is ${state}; to take it up again, open it first (kalfa planner note change ${id} --state inbox)`;
	if (mode) return `it is marked as autonomous, so a worker starts it (kalfa agents worker --note ${id}); for guided work take the mark away first (kalfa planner note change ${id} --mode guided)`;
	if (!task) return undefined;
	const project = task.key ?? of ?? key;
	const record = liveOrArchivedRecordOf(projectLayerOfKey(homeOfKey(env, project), project), task.id);
	if (record?.header.status !== 'open') return undefined;
	return `its Task ${task.id} is open already${project === key ? `; go on with it (kalfa planner task switch ${task.id})` : ` in ${project}`}`;
}

/** The text of the Note that its goal does not say: the user's words, and what an agent wrote beside them. */
function textBeside({ id, words = [], body }: Note, goal: string): string | undefined {
	const own = words.filter((one) => !replyIn(one)).map(({ text }) => text.trim());
	const parts = [...own, body?.trim()].filter((part) => part && onOneLine(part) !== goal);
	if (!parts.length) return undefined;
	const text = parts.join('\n\n');
	return text.length > TEXT_MAX ? `${cutText(text, TEXT_MAX)} …\n(whole: kalfa planner note show ${id})` : text;
}

/** The work of the Note `id` for a guided Task of `project`; refused, with nothing written, when it may not start one. */
export function workInNote(id: string, project: Project, env: NodeJS.ProcessEnv): WorkInNote {
	const key = taskProject(project.root, env);
	const { place: here } = sessionContext(env, project);
	const read = (): Kept<Note> => {
		const kept = find(id, env, here, key);
		const why = refused(kept, key, env);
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
				// What was put off is taken up on the user's word, also where it was they who put it off.
				const isPutOff = now.state === 'deferred';
				const operator = isPutOff && now.yours?.includes('place') === true;
				const set: NoteSet = { task: { id: task, ...(projectOf({ value: now, place }) !== key && { key }) }, ...(isPutOff && { state: 'inbox' }) };
				const outcome = applyChanges({ env, here, operator, first: [place] }, [{ change: id, base: version, set }]);
				if ('conflicts' in outcome) throw new KalfaError(`${id}: it changed in this moment, so nothing was started; run the command again`);
				return make();
			}) as ReturnType<typeof make>,
	};
}

/** Changes the Notes that name the Task `id` of the project `key`, those that `isMeant`; gives their ids. */
function changeNotesOf(id: string, key: string, env: NodeJS.ProcessEnv, isMeant: (note: Note) => boolean, set: NoteSet): string[] {
	const here = placeOf(env, key);
	const namesIt = (kept: Kept<Note>): boolean => kept.value.task?.id === id && (kept.value.task.key ?? projectOf(kept)) === key;
	return scanNotes(placesOfProject(env, here, key))
		.notes.filter((kept) => namesIt(kept) && isMeant(kept.value))
		.flatMap(({ value, version, place }) => {
			const outcome = applyChanges({ env, here, operator: false, first: [place] }, [{ change: value.id, base: version, set }]);
			return 'conflicts' in outcome ? [] : [value.id];
		});
}

/**
 * Whether the user was there as the Task ended, so that its end is that of its
 * Note too. The result of a worker or of an autonomous Task still waits for them,
 * and a screen shows that by exactly this: the Task has ended and its Note has not.
 */
const endsWithUser = ({ header: { mode, starter, thread } }: TaskRecord, env: NodeJS.ProcessEnv): boolean => !mode && !starter && !thread && !taskRoleOf(env);

const resultOf = (id: string): string => `Task ${id} closed`;

/** Ends the Notes of a guided Task that has ended, unless its finish line was not met: the work is still to be done then. */
export function endNotes(record: TaskRecord, key: string, env: NodeJS.ProcessEnv): string[] {
	if (!endsWithUser(record, env) || verdictOf(record) === 'not met') return [];
	return changeNotesOf(record.id, key, env, ({ state }) => !isClosed(state), { state: 'done', result: resultOf(record.id) });
}

/** Opens the Notes again that ended with the Task, now that it goes on. */
export const reopenNotes = (id: string, key: string, env: NodeJS.ProcessEnv): string[] => changeNotesOf(id, key, env, ({ state, closed }) => state === 'done' && closed?.result === resultOf(id), { state: 'inbox' });

/** Frees the Notes of a Task that nobody meant: their work has not begun. */
export const freeNotesOf = (id: string, key: string, env: NodeJS.ProcessEnv): string[] => changeNotesOf(id, key, env, ({ state }) => !isClosed(state), { task: null });
