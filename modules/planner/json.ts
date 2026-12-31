// The documents of `kalfa planner … --json`, and of `kalfa defer` and `kalfa
// notes`, which it replaces (src/cli/json.ts has the rules of their number).
import type { HostSessionJson } from '../../src/cli/json.ts';
import type { NotesPlace } from '../../src/core/memory/notes.ts';
import type { BoosterBlock, Note, NotePart, NoteState, Topic, TopicPart } from '../../src/core/planner/note.ts';
import type { Kept } from '../../src/core/planner/note-files.ts';
import type { NoteLayer, NotePlace } from '../../src/core/planner/note-places.ts';
import type { Conflict } from '../../src/core/planner/note-store.ts';
import { type Reply, type ReplyKind, waitingReply } from '../../src/core/planner/reply.ts';
import { openAnywhere, type Plan, type PlanPart, type PlanStatus, type PlanStep, type Progress, progressOf, type StepState } from '../../src/core/plans.ts';
import { taskShortId } from '../../src/core/short-id.ts';
import { afterOf } from '../../src/core/task-after.ts';
import type { Live } from '../../src/core/task-live.ts';
import { type Debrief, debriefOf, nextCardsOf, nextLine, partName, type Parts, spokenParts, taskBranches, type TaskEnd, type TaskRecord } from '../../src/core/task-record.ts';
import { lastWrite } from '../../src/core/task-store.ts';
import type { WorkKind } from '../../src/core/work-kind.ts';
import type { WorkMode } from '../../src/core/work-mode.ts';
import type { PartState } from './parts.ts';

/** Parts in the order they were written; an object would lose it in some readers. */
export interface PartJson {
	name: string;
	text: string;
}

/** `kalfa planner task list --json`: `{ schema, tasks: TaskJson[] }`. */
export interface TaskJson {
	id: string;
	shortId: string;
	goal: string;
	status: 'open' | 'closed';
	/** The first of `branches`. */
	branch?: string;
	/** The branches of its code; none for a Task that its session holds. */
	branches: string[];
	/** The Plan's path from the repository root. */
	plan?: string;
	doneWhen?: string;
	/** The kind of work; absent where nobody named it. */
	kind?: WorkKind;
	/** Its session asks the user nothing; absent on a guided Task. */
	mode?: WorkMode;
	/** How an autonomous Task ended that is not done; absent on one that is, and on an open one. */
	end?: TaskEnd;
	/** The Task of the same card that this one goes on from, and the user's reply that started it; absent on one that began anew. */
	after?: { task: string; reply: ReplyKind };
	/** The request thread a worker session's Task does the work of. */
	thread?: string;
	/** The session that started the Task's worker or orchestrator for the user's own work. For a Task that went on on another machine (`kalfa agents continue`), a session there: its orchestrator's, the user's own that works on it, or, with the `id` `main`, whichever main session of its Agent the user types in next; one with a `thread` has it only then. */
	starter?: HostSessionJson;
	/** The session that has the Task as its own where the Task has no `branch`: an orchestrator, whose Task has `parts` from its start, or a worker that was started with a name, whose Task has them once it leads. The last one where it started more than once, also after the Task closed. Absent for any other Task, whose session is the one on its branch, and for an orchestrator's Task from before 2026-12-13 that its session has not written since. */
	session?: HostSessionJson;
	/** The Task went on on another machine: which one, since when, and the session of this machine that had it, live or not. Absent for every other Task. `since` is absent once the Task is closed, and where the history of the memory does not say it. */
	moved?: { to: string; since?: string; session: HostSessionJson };
	/** The local day; `startedAt` is the exact time. */
	started: string;
	/** ISO 8601 in UTC, as every `…At` and `…Times` here; absent for a Task started before 2026-12-12. */
	startedAt?: string;
	/** The local day; `closedAt` is the exact time. */
	closed?: string;
	/** Absent while the Task is open, and for one closed before 2026-12-12. */
	closedAt?: string;
	reconciled?: string;
	/** The absolute path of the Task Record: in the project's layer of the Memory home, or in the main checkout of a repository whose records have not moved there. */
	record: string;
	/** When the Task Record was last written, ISO 8601 in UTC. */
	updated: string;
	sectionTitles: string[];
	/** When each Section of `sectionTitles` closed, in the same order; null for one closed before 2026-12-12. */
	sectionTimes: (string | null)[];
	/** What comes next in one line: the first open step, else the first line of the Next part of the close or of the last Section. */
	next?: string;
	/** The parts of a Task that its session leads, in the order they started: on an orchestrator's Task from its start, also with none yet, and on that of a worker from the first part that it started. Absent for any other Task. A Task with a `branch` and `parts` is of a worker that leads. */
	parts?: WorkPartJson[];
	/** The ids of the Notes that the close names as the next steps; absent where it names none. A Note of another project is among them by its id alone. */
	nextCards?: string[];
	/** Where the work stands now; absent when nobody wrote it down. */
	live?: LiveJson;
	/** Only in the list: the sessions of this machine that wrote to it last, the newest first, by the name of their host or harness and its id of them. */
	sessions?: { host: string; id: string; at: string }[];
	/** Only in the list of every project: the project's key, and its folder on this machine where a session started in it. */
	project?: string;
	folder?: string;
}

/** The live part of a Task: each text as Markdown. */
export interface LiveJson {
	steps: { text: string; done: boolean }[];
	decisions?: string;
	questions?: string;
	files?: string;
	notes?: string;
}

/** A part of the work of an orchestrator, or of a worker that leads: the Task of a worker that it started, or a request thread it sent. Its state is read from the part's own record when the command runs. */
export interface WorkPartJson {
	kind: 'task' | 'thread';
	/** The Task's id (`kalfa planner task show`), or the thread's (`kalfa agents request show`). */
	id: string;
	/** `open` or `closed` for a Task, a thread's status for a thread; absent when the record cannot be read. */
	status?: string;
	/** The Task's goal, or the request's summary. */
	title?: string;
	/** A closed Task: `holds`, `not met` or `not answered`. */
	verdict?: string;
	/** A Task: the first line of its Next. */
	next?: string;
	/** A thread: the Agent that received the request. */
	to?: string;
	/** A thread: `operator` while it waits for the user's release. */
	waits?: 'operator';
	/** Why the record cannot be read; `kind` and `id` are all that is known then. */
	problem?: string;
}

/** A closed Section: its parts, and where it was made; absent in one from before 2026-12-13. */
export interface SectionJson {
	title: string;
	parts: PartJson[];
	/** The machine it closed on. */
	machine?: string;
	/** The commit that was checked out there; absent in a checkout without one. */
	commit?: string;
	/** How many commits up to `commit` no remote branch had. */
	unpushed?: number;
}

/** An earlier Task of a card. One whose record is not on this machine has its `id` alone. */
export interface EarlierTaskJson {
	id: string;
	closedAt?: string;
	/** As in TaskJson: absent on one that is done. */
	end?: TaskEnd;
	brief?: Debrief;
}

/** `kalfa planner task show --json`: `{ schema, task: TaskDetailJson }`; it reads an archived Task too. */
export interface TaskDetailJson extends TaskJson {
	sections: SectionJson[];
	/** The closing parts. `Not checked` says what nobody checked, or the word none; without it the close did not say. */
	close?: PartJson[];
	/** The debrief of an autonomous Task that is closed: the same close as the user reads it. One that is not done has `why` in place of `proof`, and can be without `see` and `undo`. `decisions` is empty when the session took none. */
	brief?: Debrief;
	/** Of a Task with `after`: every earlier one of its card, the newest first, so that a debrief can cover all that the card merged. */
	before?: EarlierTaskJson[];
}

export interface StepJson {
	state: StepState;
	text: string;
	label: string;
	/** Line in the file (1-based). */
	line: number;
	subItems: StepJson[];
}

/** The first open step of a Plan or a part, and its first open sub-item. */
export interface NextStepJson {
	label: string;
	line: number;
	subItem?: { label: string; line: number };
}

export interface PlanPartJson {
	/** The `##` heading; none for the steps above the first one. */
	group?: string;
	line: number;
	doneWhen?: string;
	progress: Progress;
	next?: NextStepJson;
}

/** `kalfa planner plan list --json`: `{ schema, plans: PlanJson[], problems: string[] }`. */
export interface PlanJson {
	path: string;
	title: string;
	status: PlanStatus;
	progress: Progress;
	next?: NextStepJson;
	parts: PlanPartJson[];
}

/** `kalfa planner plan show --json`: `{ schema, plan: PlanDetailJson }`, with every step, not only the open ones. */
export interface PlanDetailJson extends PlanJson {
	parts: (PlanPartJson & { steps: StepJson[] })[];
}

/** `kalfa defer list --json`: `{ schema, items: DeferredJson[], problems: string[] }`. */
export interface DeferredJson {
	id: string;
	layer: 'personal' | 'project';
	/** The project key; the Personal layer has none. */
	key?: string;
	status: 'open' | 'taken' | 'dropped';
	summary: string;
	created: string;
	/** What brings it back: only reported, it never starts the work. */
	condition?: string;
	closed?: string;
}

/** `kalfa defer show --json`: `{ schema, item: DeferredDetailJson }`. */
export interface DeferredDetailJson extends DeferredJson {
	/** Markdown. */
	body: string;
}

/**
 * `kalfa notes --json`: `{ schema, places: NotesPlaceJson[], problems: string[] }`,
 * a place per folder in the order they were given, or with `--all` every place
 * that holds notes.
 */
export interface NotesPlaceJson {
	/** The absolute path of the folder that was asked for; absent with `--all`. */
	folder?: string;
	/** The project key; absent for the place of what belongs to no repository, a folder that is gone included. */
	key?: string;
	/** The absolute path of the folder for the notes, one JSON file each; it may not be there yet. */
	dir: string;
	/** Whether what is written there goes to the user's other machines. */
	shared: boolean;
}

export const notesPlaceJson = ({ folder, key, dir, shared }: NotesPlace & { folder?: string }): NotesPlaceJson => ({ folder, key, dir, shared });

/**
 * A Note (ADR 0006). `kalfa planner note list --json`: `{ schema, machine, notes:
 * NoteJson[], topics: TopicJson[], places: NoteFolderJson[], problems: string[] }`;
 * `show`, `add` and `change`: `{ schema, note: NoteJson }`; `apply`: `{ schema,
 * notes, topics }` with what it added or changed. `machine` is the name that this
 * machine has in `ready` and `made` of what is written here. `change` and `apply`
 * give `tell` too where the change made the work of an open Task guided: `{ task,
 * text }[]`, a line to type into the session of each Task; no key where there is
 * nothing to tell.
 */
export interface NoteJson {
	id: string;
	/** Names the text of its file: what a change gives as `base`. */
	version: string;
	/** `machine` is for what is of no one project and stays on this machine. */
	layer: NoteLayer;
	/** The project key; on a Note of no project's layer only where the file says it. */
	key?: string;
	/** Whether it goes to the user's other machines. */
	shared: boolean;
	state: NoteState;
	/**
	 * The user's yes to autonomous work, and the machine that starts it; absent on a guided Note. `changed` is the
	 * time of the mark, and then of the last change of its title, words, body, goal, doneWhen or kind.
	 */
	mode?: { is: WorkMode; at: string; machine?: string; changed: string };
	/** The user's reply to the Task in `task`, which has ended, while it waits for its start; an undo can have no `text`. */
	reply?: Reply;
	/** The user's own words, the newest first. Each time is as it was written, also one with nine digits behind the second. A reply begins with a line `[go-on <task>]` or `[undo <task>]`. */
	words: { text: string; written: string }[];
	title?: string;
	/** Markdown. */
	body?: string;
	goal?: string;
	doneWhen?: string;
	/** The kind of work; absent where nobody named it. */
	kind?: WorkKind;
	/** The id of its topic. */
	topic?: string;
	/** What brings it back: only reported, it never starts the work. */
	condition?: string;
	/** What the user gave it themselves. */
	yours: NotePart[];
	task?: { id: string; key?: string };
	/** The user's yes, and the machine that starts the work. */
	ready?: { at: string; machine?: string };
	/** A day where no time is known, as in `made`. */
	closed?: { at: string; result?: string };
	made: { at: string; machine?: string };
	/** booster's own fields, as it wrote them. */
	booster?: BoosterBlock;
}

/** A group of Notes. */
export interface TopicJson {
	id: string;
	version: string;
	layer: NoteLayer;
	key?: string;
	shared: boolean;
	name: string;
	about?: string;
	yours: TopicPart[];
	made: string;
	booster?: BoosterBlock;
}

/** A folder for Notes; it may not be there yet. */
export interface NoteFolderJson {
	layer: NoteLayer;
	key?: string;
	shared: boolean;
	/** The absolute path. */
	dir: string;
	/** What is written there: 1 the cards and deferred items from before the Note, 2 Notes. */
	form: 1 | 2;
	/** The folders given with `--folder` whose Notes lie there, as absolute paths; absent when there is none. */
	folders?: string[];
}

/** With the exit code 3: `{ schema, conflicts: NoteConflictJson[] }`. Nothing was written. */
export interface NoteConflictJson {
	/** `topic-<id>` for a topic. */
	id: string;
	/** `home`: its text would land in another home than `expectedHome` names. */
	why: 'changed' | 'gone' | 'home';
	/** The Note, or the topic, as it is now; absent when there is none. */
	note?: NoteJson;
	topic?: TopicJson;
}

const keptJson = ({ value, version, place }: Kept<Note | Topic>) => ({ id: value.id, version, layer: place.layer, key: place.key ?? value.key, shared: place.shared });

export function noteJson(kept: Kept<Note>): NoteJson {
	const { state, mode, words = [], title, body, goal, doneWhen, kind, topic, condition, yours = [], task, ready, closed, made, booster } = kept.value;
	return { ...keptJson(kept), state, mode, reply: waitingReply(kept.value), words, title, body, goal, doneWhen, kind, topic, condition, yours, task, ready, closed, made, booster };
}

export function topicJson(kept: Kept<Topic>): TopicJson {
	const { name, about, yours = [], made, booster } = kept.value;
	return { ...keptJson(kept), name, about, yours, made, booster };
}

export const noteFolderJson = ({ layer, key, shared, dir }: NotePlace, form: 1 | 2, folders?: string[]): NoteFolderJson => ({ layer, key, shared, dir, form, folders });

export const noteConflictJson = ({ id, why, note, topic }: Conflict): NoteConflictJson => ({ id, why, note: note && noteJson(note), topic: topic && topicJson(topic) });

const partsJson = (parts: Parts): PartJson[] => [...parts].map(([name, text]) => ({ name: partName(name), text }));

export function taskJson(record: TaskRecord, project: string, moved?: TaskJson['moved'], parts?: readonly PartState[]): TaskJson {
	const { id, path, header, sections } = record;
	const after = afterOf(record);
	return {
		id,
		shortId: taskShortId(project, id),
		goal: header.goal,
		status: header.status,
		branch: taskBranches(header)[0],
		branches: [...taskBranches(header)],
		plan: header.plan,
		doneWhen: header['done-when'],
		kind: header.kind,
		mode: header.mode,
		end: header.end,
		after: after && { task: after.task, reply: after.reply.is },
		thread: header.thread,
		starter: header.starter,
		session: header.session,
		moved,
		started: header.started,
		startedAt: header['started-at'],
		closed: header.closed,
		closedAt: header['closed-at'],
		reconciled: header.reconciled,
		record: path,
		updated: lastWrite(record).toISOString(),
		sectionTitles: sections.map((s) => s.title),
		sectionTimes: sections.map((s) => s.closedAt ?? null),
		next: nextLine(record),
		parts: parts?.map(workPartJson),
		nextCards: nextCardsOf(record),
		live: record.live && liveJson(record.live),
	};
}

const liveJson = ({ steps, texts: { Decisions: decisions, Questions: questions, Files: files, Notes: notes } }: Live): LiveJson => ({ steps, decisions, questions, files, notes });

const workPartJson = ({ kind, id, status, title, verdict, next, to, waits, problem }: PartState): WorkPartJson => ({ kind, id, status, title, verdict, next, to, waits, problem });

const earlierTaskJson = ({ id, record }: { id: string; record?: TaskRecord }): EarlierTaskJson => ({ id, closedAt: record?.header['closed-at'], end: record?.header.end, brief: record && debriefOf(record) });

export function taskDetailJson(record: TaskRecord, project: string, parts?: readonly PartState[], moved?: TaskJson['moved'], before: readonly { id: string; record?: TaskRecord }[] = []): TaskDetailJson {
	return {
		...taskJson(record, project, moved, parts),
		sections: record.sections.map(({ title, parts, machine, commit, unpushed }) => ({ title, parts: partsJson(parts), machine, commit, unpushed })),
		close: record.close && partsJson(spokenParts(record.close)),
		brief: debriefOf(record),
		before: before.length ? before.map(earlierTaskJson) : undefined,
	};
}

const stepJson = ({ state, text, label, line, subItems }: PlanStep): StepJson => ({ state, text, label, line, subItems: subItems.map(stepJson) });

function nextStepJson(steps: PlanStep[]): NextStepJson | undefined {
	const [next] = openAnywhere(steps);
	if (!next) return undefined;
	const [sub] = openAnywhere(next.subItems);
	return { label: next.label, line: next.line, subItem: sub && { label: sub.label, line: sub.line } };
}

const planPartJson = ({ group, line, doneWhen, steps }: PlanPart): PlanPartJson => ({ group, line, doneWhen, progress: progressOf(steps), next: nextStepJson(steps) });

export function planJson(plan: Plan): PlanJson {
	return {
		path: plan.path,
		title: plan.title,
		status: plan.status,
		progress: progressOf(plan.steps),
		next: nextStepJson(plan.steps),
		parts: plan.parts.map(planPartJson),
	};
}

export function planDetailJson(plan: Plan): PlanDetailJson {
	return { ...planJson(plan), parts: plan.parts.map((part) => ({ ...planPartJson(part), steps: part.steps.map(stepJson) })) };
}
