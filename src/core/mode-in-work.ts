// The mode of a Task in work (ADR 0005). Its record says how it began; whether
// it is still autonomous says the Note that names it, since the user can
// make the card guided at any time, on any machine. For a part of other work
// that is the Note of the Task that it is a part of, an orchestrator's or that of
// a worker that leads. Where no Note names
// the Task any more, nobody has a yes to it, so it is guided; a Note that cannot
// be read says nothing, and the record holds.
import { existsSync } from 'node:fs';
import { agentHostOf, type HostOf } from './agent-host.ts';
import { KalfaError } from './errors.ts';
import { type HostSession, sameSession } from './host-session.ts';
import { readLine } from './line-of-work.ts';
import { projectLayerOfKey } from './memory/home.ts';
import { homeOfKey, placeOf } from './memory/homes.ts';
import type { Note } from './planner/note.ts';
import { type Kept, projectOf, scanNotes } from './planner/note-files.ts';
import { placesOfProject } from './planner/note-places.ts';
import { newestReply } from './planner/reply.ts';
import { afterOf, isAfter } from './task-after.ts';
import type { TaskRecord } from './task-record.ts';
import { roleOfTask } from './task-role.ts';
import { readRecordOf, scanRecordsOf, taskProject } from './task-store.ts';
import type { WorkMode } from './work-mode.ts';

const layerOf = (key: string, env: NodeJS.ProcessEnv) => projectLayerOfKey(homeOfKey(env, key), key);

/** The Notes of the project `key` that a session in it finds, and whether every file could be read. */
function notesOf(key: string, env: NodeJS.ProcessEnv): { notes: Kept<Note>[]; isWhole: boolean } {
	const { notes, faults } = scanNotes(placesOfProject(env, placeOf(env, key), key));
	return { notes: notes.filter((note) => projectOf(note) === key), isWhole: !faults.length };
}

/** Whether the Note names the Task `id` of its own project `key`. */
const namesTask = ({ value: { task } }: Kept<Note>, id: string, key: string): boolean => task?.id === id && (task.key ?? key) === key;

/** The Notes of the project `key` that name its Task `id`. */
export const notesOfTask = (id: string, key: string, env: NodeJS.ProcessEnv): Kept<Note>[] => notesOf(key, env).notes.filter((note) => namesTask(note, id, key));

/** The Task of the project `key` that the line of work of `session` names. */
function taskOnLine(session: HostSession, key: string, env: NodeJS.ProcessEnv): string | undefined {
	const line = readLine(env, session);
	return line && existsSync(line.repo) && taskProject(line.repo, env) === key ? line.task : undefined;
}

/** The open Task that the worker's Task `record` is a part of. It lists the part once the worker has started, and until then the record has the session that leads it as the starter: a Task with a name says which session that is, and for one with a branch the line of work of that session does. */
function wholeOf({ id, header: { starter } }: TaskRecord, key: string, env: NodeJS.ProcessEnv): TaskRecord | undefined {
	const open = scanRecordsOf(layerOf(key, env)).records.filter((record) => record.header.status === 'open' && record.id !== id);
	const listing = open.find(({ header: { parts = [] } }) => parts.some((part) => 'task' in part && part.task === id && (part.project ?? key) === key));
	if (listing || !starter) return listing;
	const led = taskOnLine(starter, key, env);
	return open.find(({ id: task, header }) => !!header.starter && (sameSession(header.session, starter) || task === led));
}

/** Whether the close of this Task, which took back the work of its card, has freed the Note and did not come to its end. */
const isFreedBy = (record: TaskRecord, { value: { task, words } }: Kept<Note>): boolean => {
	const reply = newestReply(words);
	return !task && !!afterOf(record)?.undoes && !!reply && isAfter(record, reply);
};

/** How the Task `record` of the project `key` goes on now: autonomous, or guided, which has no word. */
export function modeInWork(record: TaskRecord, key: string, env: NodeJS.ProcessEnv): WorkMode | undefined {
	const { mode, status, starter, parts } = record.header;
	if (!mode || status !== 'open') return mode;
	const { notes, isWhole } = notesOf(key, env);
	const naming = (id: string) => notes.filter((note) => namesTask(note, id, key));
	const own = naming(record.id);
	const whole = !own.length && starter && !parts ? wholeOf(record, key, env) : undefined;
	const deciding = whole ? naming(whole.id) : own;
	if (deciding.length) return deciding.some(({ value }) => value.mode) ? mode : undefined;
	return !isWhole || notes.some((note) => isFreedBy(record, note)) ? mode : undefined;
}

/** The record as the work goes on now: without its mode once the user made it guided. */
export function asInWork(record: TaskRecord, key: string, env: NodeJS.ProcessEnv): TaskRecord {
	if (modeInWork(record, key, env) === record.header.mode) return record;
	const { mode: _, ...header } = record.header;
	return { ...record, header };
}

const GUIDED_NOW =
	'The user made this work guided, so its Task is not autonomous any more. From now on ask them in this session for each choice that is theirs, and wait for their yes where a rule or a skill wants one. What you were told of an autonomous Task does not hold any more: its close has no See, no Undo and no --end, and before it you ask them whether the Done when holds.';
const GUIDED_PARTS = ' Its workers in work are guided from now on too, and so is each new one.';

/** What the session of `record` hears when that began autonomous and is guided now, in one line. */
export const guidedNowLines = ({ header: { mode, parts } }: TaskRecord, now: WorkMode | undefined): string[] => (mode && !now ? [`${GUIDED_NOW}${parts ? GUIDED_PARTS : ''}`] : []);

/** What to type into the session of a Task. */
export interface Tell {
	task: string;
	text: string;
}

/** What the sessions in work on the Task `id` hear once a change took the mark from its Note: its own, and those of its workers. Nothing where it is still autonomous, has ended or cannot be read. */
export function tellsOf({ id, key }: { id: string; key: string }, env: NodeJS.ProcessEnv, hostOf: HostOf = agentHostOf): Tell[] {
	const layer = layerOf(key, env);
	const read = (task: string): TaskRecord | undefined => {
		try {
			return readRecordOf(layer, task);
		} catch (error) {
			if (error instanceof KalfaError) return undefined;
			throw error;
		}
	};
	const tell = (record: TaskRecord | undefined): Tell[] => {
		if (record?.header.status !== 'open') return [];
		return guidedNowLines(record, modeInWork(record, key, env)).map((line) => ({ task: record.id, text: `kalfa ${roleOfTask(record, env, () => hostOf(env)) ?? (record.header.parts ? 'orchestrator' : 'worker')}: ${line}` }));
	};
	const own = read(id);
	const told = tell(own);
	const parts = (own?.header.parts ?? []).flatMap((part) => ('task' in part && (part.project ?? key) === key ? [part.task] : []));
	return told.length ? [...told, ...parts.flatMap((part) => tell(read(part)))] : [];
}
