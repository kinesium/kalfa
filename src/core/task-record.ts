// The Task Record: where the work of one Task stands now (task-live.ts), and
// its Sections with what was done, found with proof, decided, what to remember
// and the next step. Where it lives is task-store.ts; this is the file itself: a
// YAML header, the live part, then one `## Section:` block per closed Section,
// each made of a `*Closed <time>*` line and `**Part:** text` parts. A record from before 2026-12-12 has days only: no
// `started-at`, `closed-at` or Closed line, and nothing fills them in later.
// Since 2026-12-13 the Closed line also says where the Section was made (ADR
// 0004): `*Closed <time> on <machine> at <commit>, <n> commits not pushed*`,
// with no commit for a checkout that had none yet.
import { stringify } from 'yaml';
import { z } from 'zod';
import { KalfaError } from './errors.ts';
import { hostSessionSchema, sessionWords } from './host-session.ts';
import { isProjectKey } from './memory/home.ts';
import { recordId } from './memory/record.ts';
import { cutText } from './cut-text.ts';
import { oneLine } from './one-line.ts';
import { fromRecordText, toRecordText } from './record-text.ts';
import { isEmptyLive, isLivePart, type Live, LIVE_PARTS, liveLines, noLive, renderLive, stepsDone, withPart } from './task-live.ts';
import { MACHINE_NAME } from './settings.ts';
import { parseVersioned, type VersionedFormat } from './versioned-file.ts';
import { workKind } from './work-kind.ts';
import { AUTONOMOUS, STOP_REASONS } from './work-mode.ts';

/** The part that marks the findings for Long-term memory, one bullet each (ADR 0003). */
export const REMEMBER_PART = 'Remember';
/** The Core's parts, in the order a Section prints them. Module parts are `<module>.<part>`. */
export const CORE_PARTS = ['Done', 'Found', 'Decisions', REMEMBER_PART, 'Next'] as const;
/** Old part names, read and written as their new name, so older records and habits still work. */
const RENAMED_PARTS: Readonly<Record<string, string>> = { 'Memory candidates': REMEMBER_PART, 'Lesson candidates': REMEMBER_PART };
/** The close part that answers the Task's finish line: `holds — <proof>` or `not met — <why>`. */
export const DONE_WHEN_PART = 'Done when';
/** The parts that only the close of an autonomous Task has: how to see what changed, and how to undo it. */
export const SEE_PART = 'See';
export const UNDO_PART = 'Undo';
/** The close part that says what nobody checked, or the word none. */
export const NOT_CHECKED_PART = 'Not checked';
/**
 * How a record names that part, and the one with the ids of the Notes that the close gives as its next steps. Both are
 * parts of the planner Module there, since a kalfa from before them reads any Module part and refuses another name.
 */
const NOT_CHECKED_KEPT = 'planner.not-checked';
const NEXT_CARDS_KEPT = 'planner.next-cards';
/** The names in the close of a record's file, beside those of Modules: a new one there needs a new number of the home. */
export const CLOSE_PARTS: readonly string[] = [...CORE_PARTS, DONE_WHEN_PART, SEE_PART, UNDO_PART];
/** The names that a close is given with. */
const GUIDED_SPOKEN_PARTS: readonly string[] = [...CORE_PARTS, DONE_WHEN_PART, NOT_CHECKED_PART];
const SPOKEN_PARTS: readonly string[] = [...CLOSE_PARTS, NOT_CHECKED_PART];
/** The name of a part as a person writes and reads it. */
export const partName = (name: string): string => (name === NOT_CHECKED_KEPT ? NOT_CHECKED_PART : name);
const DONE_WHEN_ANSWER = /^(holds|not met)\s*[—–:-]\s*\S/i;
const REQUIRED_PART = 'Done';
const PART_LINE = /^\*\*([^*:]+):\*\*[ \t]*(.*)$/;
const MODULE_PART = /^([a-z][a-z0-9-]*)\.([a-z][a-z0-9-]*)$/;
const SECTION_HEADING = '## Section: ';
const CLOSE_HEADING = '## Close';
/** The line under a Section heading that tells when and where the Section closed, and its text. */
const CLOSED_LINE = /^\s*\*Closed ([^*\n]*)\*[ \t]*(?:\n|$)/;
const CLOSED_TEXT = /^(\S+)(?: on (\S+))?(?: at ([0-9a-f]{40,64}), (\d+) commits? not pushed)?$/;
/** An exact time: ISO 8601 in UTC, as `Date.toISOString()` writes it. */
const exactTime = z.iso.datetime();

/**
 * A part of work that a session leads (ADR 0005): the Task of a worker that it started, or a request thread it sent. Only
 * its name is kept, never its state, which the part's own record holds (modules/planner/parts.ts reads it).
 */
const workPartSchema = z.union([
	z.strictObject({
		task: z.string().min(1),
		/** The project key of the repository that holds the Task's record, when that is not in the checkout of the owner's own. */
		project: z.string().refine(isProjectKey, 'a repository is named by its project key, such as github.com/owner/repo').optional(),
		/** The folder of its main checkout, in a part from before 2026-12-13; only its own machine can follow it. Beside `project` while that repository has its records itself. */
		repo: z.string().min(1).optional(),
	}),
	z.strictObject({ thread: recordId }),
]);

export type WorkPart = z.infer<typeof workPartSchema>;

/** How an autonomous Task ended whose finish line does not hold: at a design that waits for the user's yes, or stopped for a reason that needs them. */
const taskEnd = z.union([
	z.strictObject({
		is: z.literal('design'),
		/** The page of the design, by its path from the repository root. */
		page: z.string().min(1).optional(),
	}),
	z.strictObject({ is: z.literal('stopped'), for: z.enum(STOP_REASONS) }),
]);

export type TaskEnd = z.infer<typeof taskEnd>;

const headerSchema = z.strictObject({
	schema: z.literal(1),
	goal: z.string().min(1),
	/** The branch of its code, where it has one; `branches` where it has more. A Task without either is held by its session. */
	branch: z.string().optional(),
	branches: z.array(z.string().min(1)).min(2).optional(),
	plan: z.string().optional(),
	/** The finish line. An agent sets it at the start; a Task that a person wrote down can have none until the work begins. */
	'done-when': z
		.string()
		.trim()
		.min(1)
		.refine((s) => !s.includes('\n'), 'the Done when line is one line')
		.optional(),
	kind: workKind.optional(),
	/** Its session asks the user nothing and ends with a debrief, since they marked the Note that it does; without it the Task is guided. */
	mode: z.literal(AUTONOMOUS).optional(),
	/** Only of an autonomous Task that is closed: one without it is done. */
	end: taskEnd.optional(),
	/** The request thread a worker session's Task does the work of (ADR 0005); its close reports there. */
	thread: recordId.optional(),
	/** The session that started the worker or the orchestrator of this Task for the user's own work (`kalfa agents worker`, `kalfa agents orchestrator`); its close reports there. */
	starter: hostSessionSchema.optional(),
	/** The session that has this Task as its own where the Task has no branch, an orchestrator's or that of a worker with a name: the last one where it started more than once; it stays after the close. For readers of the record: the session itself finds its Task by its line of work (own-task.ts). */
	session: hostSessionSchema.optional(),
	/** The parts of its work, in the order they started, on a Task that its session leads: an orchestrator's has the field from its start, with no part yet, and that of a worker from its first part. */
	parts: z.array(workPartSchema).optional(),
	status: z.enum(['open', 'closed']),
	/** The local day, and the exact time beside it. */
	started: z.iso.date(),
	'started-at': exactTime.optional(),
	closed: z.iso.date().optional(),
	'closed-at': exactTime.optional(),
	/** The day the Cleanup took the closed record's findings into Long-term memory (ADR 0003). */
	reconciled: z.iso.date().optional(),
	/** When it was last written, in the Memory home alone: the time of a file there is the time of the last sync. */
	updated: exactTime.optional(),
});

export type TaskHeader = z.infer<typeof headerSchema>;

/** The branches of the Task's code; none for one that has no code, or whose session works in the main checkout. */
export const taskBranches = ({ branch, branches }: Pick<TaskHeader, 'branch' | 'branches'>): readonly string[] => branches ?? (branch === undefined ? [] : [branch]);

/** These branches as the fields of a header, each once. */
export function branchFields(names: readonly string[]): Pick<TaskHeader, 'branch' | 'branches'> {
	const each = [...new Set(names)];
	if (each.length > 1) return { branches: each };
	return each.length ? { branch: each[0] } : {};
}

export const taskRecordFormat: VersionedFormat<TaskHeader> = { name: 'Task Record', current: 1, schema: headerSchema };

/** Parts by name, in the order they were written. */
export type Parts = Map<string, string>;

/** Where a Section was made, so another machine sees whether it has the code. */
export interface SectionOrigin {
	/** The machine it closed on. */
	machine?: string;
	/** The commit that was checked out; none in a checkout without a commit. */
	commit?: string;
	/** How many commits up to that one no remote branch had, so only that machine has them. */
	unpushed?: number;
}

export interface Section extends SectionOrigin {
	title: string;
	/** When it closed, ISO 8601 in UTC; absent, with the origin, in a Section from before the times were kept. */
	closedAt?: string;
	parts: Parts;
}

export interface TaskRecord {
	id: string;
	path: string;
	header: TaskHeader;
	/** Where the work stands now; none in a Task that nobody wrote it for. */
	live?: Live;
	sections: Section[];
	/** The parts given when the Task closed. */
	close?: Parts;
}

/** A Task id from a branch name: `feat/monitoring` → `feat-monitoring`. */
export function taskIdOf(branch: string): string {
	return branch.replace(/[^A-Za-z0-9._-]+/g, '-').replace(/^[-.]+|-+$/g, '');
}

/**
 * Splits Markdown into parts and checks their names: `known` parts (the Core
 * parts by default), or parts of the enabled Modules. Text before the first
 * part is refused.
 */
export function parseParts(text: string, isEnabled: (module: string) => boolean, where: string, known: readonly string[] = CORE_PARTS, canBeEmpty = false): Parts {
	const parts: Parts = new Map();
	let current: string | undefined;
	const lines: Record<string, string[]> = {};
	for (const line of text.replace(/\r\n/g, '\n').split('\n')) {
		const match = PART_LINE.exec(line);
		if (match) {
			const given = match[1]!.trim();
			const name = Object.hasOwn(RENAMED_PARTS, given) ? RENAMED_PARTS[given]! : given;
			checkPartName(name, isEnabled, where, known);
			if (parts.has(name)) throw new KalfaError(`${where}: the part **${name}:** is given twice`);
			parts.set(name, '');
			lines[name] = [match[2]!];
			current = name;
		} else if (current) {
			lines[current]!.push(line);
		} else if (line.trim()) {
			throw new KalfaError(`${where}: text before the first part; start each part with **<Part>:** (${known.join(', ')})`);
		}
	}
	for (const name of parts.keys()) {
		const body = lines[name]!.join('\n').trim();
		if (!body && !canBeEmpty) throw new KalfaError(`${where}: the part **${name}:** is empty`);
		parts.set(name, body);
	}
	return parts;
}

function checkPartName(name: string, isEnabled: (module: string) => boolean, where: string, known: readonly string[]): void {
	if (known.includes(name)) return;
	const module = MODULE_PART.exec(name)?.[1];
	if (module && isEnabled(module)) return;
	const hint = module ? `the Module ${module} is not enabled in kalfa.yaml` : `use ${known.join(', ')}, or <module>.<part> for an enabled Module`;
	throw new KalfaError(`${where}: unknown part **${name}:**; ${hint}`);
}

export function sectionParts(text: string, modules: readonly string[]): Parts {
	const parts = parseParts(text, (module) => modules.includes(module), 'the Section');
	if (!parts.has(REQUIRED_PART)) throw new KalfaError(`the Section needs a **${REQUIRED_PART}:** part`);
	return parts;
}

/** Parts of the live part of a Task; one that is empty, or that says `none`, clears it. */
export function liveParts(text: string): Parts {
	const parts = parseParts(text, () => false, 'the live part of the Task', LIVE_PARTS, true);
	return new Map([...parts].map(([name, body]) => [name, /^none\.?$/i.test(body) ? '' : body]));
}

/** The closing parts of the Task with this header, which may answer its finish line. */
export function closeParts(text: string, modules: readonly string[], { mode }: Pick<TaskHeader, 'mode'>): Parts {
	const parts = parseParts(text, (module) => modules.includes(module), 'the Task close', mode ? SPOKEN_PARTS : GUIDED_SPOKEN_PARTS);
	if (parts.has(NEXT_CARDS_KEPT)) throw new KalfaError('the Task close: the next cards are given with --next-card <note id>, not as a part');
	if (parts.has(NOT_CHECKED_KEPT) && parts.has(NOT_CHECKED_PART)) throw new KalfaError(`the Task close: the part **${NOT_CHECKED_PART}:** is given twice`);
	return new Map([...parts].map(([name, body]) => [name === NOT_CHECKED_PART ? NOT_CHECKED_KEPT : name, body]));
}

/** What the close says that nobody checked: `none` where it says that nothing is left, and nothing where it does not say. */
export const notCheckedOf = ({ close }: Pick<TaskRecord, 'close'>): string | undefined => close?.get(NOT_CHECKED_KEPT);

/** The close with the Notes of the next steps. */
export const withNextCards = (close: Parts | undefined, ids: readonly string[]): Parts | undefined => (ids.length ? new Map([...(close ?? []), [NEXT_CARDS_KEPT, ids.join(', ')]]) : close);

/** The ids of the Notes that the close names as the next steps; none where it names no card. */
export const nextCardsOf = ({ close }: Pick<TaskRecord, 'close'>): string[] | undefined => close?.get(NEXT_CARDS_KEPT)?.split(', ');

/** The parts of a close as a person reads them; the next cards are no text of it (nextCardsOf). */
export const spokenParts = (close: Parts): Parts => new Map([...close].flatMap(([name, body]) => (name === NEXT_CARDS_KEPT ? [] : [[partName(name), body] as const])));

/** How the finish line of a guided Task is answered, and that of an autonomous one, whose session asks nobody. */
const HOW_TO_CLOSE = [
	'Check it, ask the user whether it holds, then close again with a part:',
	`  **${DONE_WHEN_PART}:** holds — <proof>`,
	`  **${DONE_WHEN_PART}:** not met — <why, and the open record or Plan that takes the rest>`,
].join('\n');
const HOW_TO_END = [
	'This Task is autonomous: check the line yourself, ask nobody, and close again with one of the three ends:',
	`  done:    **${DONE_WHEN_PART}:** holds — <proof>, with **${SEE_PART}:** <how the user sees it, and in which version> and **${UNDO_PART}:** <how it is undone>`,
	`  design:  --end design [--page <path>] and **${DONE_WHEN_PART}:** not met — <what the yes is needed for>`,
	`  stopped: --end stopped --reason ${STOP_REASONS.join('|')} and **${DONE_WHEN_PART}:** not met — <what is needed and the question to the user, in one or two sentences, then the recommendation with its reason, which begins with "I recommend">`,
	`On a branch, commit all of the work first. Each has **Done:** <what changed>, **Decisions:** with one item per decision, "- <decision> Alternative: <other>", or the word none, and **${NOT_CHECKED_PART}:** with what nobody checked, or the word none.`,
].join('\n');

/**
 * A Task with a finish line closes only when the close answers it, so the
 * agent checks the line and, in guided work, asks the user first. A Task
 * from before the line existed closes as it did.
 */
export function checkDoneWhen(header: TaskHeader, close: Parts | undefined): void {
	const line = header['done-when'];
	if (!line) return;
	const answer = close?.get(DONE_WHEN_PART);
	const how = header.mode ? HOW_TO_END : HOW_TO_CLOSE;
	if (!answer) throw new KalfaError(`the Task has a finish line:\n  Done when: ${line}\n${how}`);
	if (!DONE_WHEN_ANSWER.test(answer)) {
		const given = answer.split('\n')[0];
		throw new KalfaError(`the **${DONE_WHEN_PART}:** part starts with "holds — " or "not met — " and the reason, not "${given}".\n${how}`);
	}
}

/** A decision that an autonomous session took by itself, with the one that the user can ask for in its place. */
export interface Decision {
	text: string;
	alternative: string;
}

const onOneLine = (text: string): string => text.replace(/\s+/g, ' ').trim();

const NO_DECISION = /^none\.?$/i;
const DECISION = /^([^]*?\S)\s*\bAlternative:\s*(\S[^]*)$/;

/** The decisions of a close, one item each, and the first line of each item that names no alternative. */
function decisionsIn(text: string): { decisions: Decision[]; faults: string[] } {
	if (NO_DECISION.test(text.trim())) return { decisions: [], faults: [] };
	const found: { decisions: Decision[]; faults: string[] } = { decisions: [], faults: [] };
	for (const block of text.split(/^(?=- )/m).filter((item) => item.trim())) {
		const [, decision, alternative] = (block.startsWith('- ') && DECISION.exec(block.slice(2).trim())) || [];
		if (decision && alternative) found.decisions.push({ text: onOneLine(decision), alternative: onOneLine(alternative) });
		else found.faults.push(block.trim().split('\n')[0]!);
	}
	return found;
}

/** Refuses the close of an autonomous Task that is not one of its three ends with a whole debrief, and of a guided one that has an end. */
export function checkEnd(header: TaskHeader, close: Parts | undefined, end: TaskEnd | undefined): void {
	if (!header.mode) {
		if (end) throw new KalfaError('this Task is guided, and only an autonomous one closes with --end; say how it stands in **Done when:** alone');
		return;
	}
	const refuse = (why: string): never => {
		throw new KalfaError(`${why}\n${HOW_TO_END}`);
	};
	const holds = /^holds/i.test(close?.get(DONE_WHEN_PART) ?? '');
	if (holds && end) refuse(`a Task whose finish line holds is done, so it has no --end ${end.is}`);
	if (!holds && !end) refuse('an autonomous Task whose finish line does not hold says how it ended, with --end');
	for (const part of [REQUIRED_PART, 'Decisions', ...(holds ? [SEE_PART, UNDO_PART] : [])]) if (!close?.has(part)) refuse(`the close of an autonomous Task needs the part **${part}:**`);
	const { faults } = decisionsIn(close!.get('Decisions')!);
	if (faults.length) refuse(`**Decisions:** is a list of "- <decision> Alternative: <other>", or the word none, and this is neither: ${faults.map((fault) => `"${oneLine(fault, 80)}"`).join(', ')}`);
}

/** How a closed Task's close answered its finish line. */
export type Verdict = 'holds' | 'not met' | 'not answered';

export function verdictOf(record: TaskRecord): Verdict {
	const answer = /^(holds|not met)/i.exec(record.close?.get(DONE_WHEN_PART) ?? '')?.[1]?.toLowerCase();
	return (answer as Verdict | undefined) ?? 'not answered';
}

/** The verdict, with the end of an autonomous Task that needs the user: `not met, stopped: secret`. */
export function verdictWords(record: TaskRecord): string {
	const { end } = record.header;
	return [verdictOf(record), ...(end ? [end.is === 'design' ? `it ends at a design${end.page ? ` (${end.page})` : ''}` : `stopped: ${end.for}`] : [])].join(', ');
}

/** What the answer to the finish line says behind its verdict and the dash: the proof, or why it does not hold. Empty when it says nothing. */
export function reasonOf(record: TaskRecord): string {
	const reason = (record.close?.get(DONE_WHEN_PART) ?? '').replace(/^(?:holds|not met)\s*[—–:-]*\s*/i, '');
	return /[\p{L}\p{N}]/u.test(reason) ? reason : '';
}

/** What the user reads of an autonomous Task that ended. */
export interface Debrief {
	changed: string;
	decisions: Decision[];
	see?: string;
	/** Of a Task that is done. */
	proof?: string;
	/** Of one that ended at a design or stopped. */
	why?: string;
	undo?: string;
	/** What nobody checked, or the word none; absent where the close does not say. */
	notChecked?: string;
}

/** The debrief of a closed autonomous Task; none of any other. */
export function debriefOf(record: TaskRecord): Debrief | undefined {
	const { header, close } = record;
	if (!header.mode || header.status !== 'closed' || !close) return undefined;
	const reason = reasonOf(record);
	return {
		changed: close.get(REQUIRED_PART) ?? '',
		decisions: decisionsIn(close.get('Decisions') ?? 'none').decisions,
		see: close.get(SEE_PART),
		...(verdictOf(record) === 'holds' ? { proof: reason } : { why: reason }),
		undo: close.get(UNDO_PART),
		notChecked: notCheckedOf(record),
	};
}

function renderParts(parts: Parts): string {
	return [...parts].map(([name, body]) => `**${name}:** ${toRecordText(body)}`).join('\n\n');
}

/** Commits that only one machine has, in words. */
export const notPushed = (n: number): string => `${n} ${n === 1 ? 'commit' : 'commits'} not pushed`;

function closedLine({ closedAt, machine, commit, unpushed = 0 }: Section): string[] {
	if (!closedAt) return [];
	return [`*Closed ${closedAt}${machine ? ` on ${machine}` : ''}${commit ? ` at ${commit}, ${notPushed(unpushed)}` : ''}*`];
}

function renderSection(section: Section): string {
	return [`${SECTION_HEADING}${section.title}`, ...closedLine(section), renderParts(section.parts)].join('\n\n');
}

/** What the Closed line of a Section says. */
function parseClosed(text: string, where: string): Omit<Section, 'title' | 'parts'> {
	const [, closedAt, machine, commit, unpushed] = CLOSED_TEXT.exec(text) ?? [];
	if (!exactTime.safeParse(closedAt).success || (machine && !MACHINE_NAME.test(machine))) {
		throw new KalfaError(`${where}: '${text}' is not a time in UTC such as 2026-12-12T08:14:03.000Z, with the machine, the commit and the commits not pushed or without them`);
	}
	return { closedAt, ...(machine && { machine }), ...(commit && { commit, unpushed: Number(unpushed) }) };
}

const writtenParts = (body: string, isEnabled: (module: string) => boolean, path: string, known?: readonly string[]): Parts =>
	new Map([...parseParts(body, isEnabled, path, known)].map(([name, text]) => [name, fromRecordText(text)]));

/** A Section's closing time and origin, when its block starts with them, and the parts below. */
function parseSection(title: string, body: string, isEnabled: (module: string) => boolean, path: string): Section {
	const closed = CLOSED_LINE.exec(body)?.[1];
	if (closed === undefined) return { title, parts: writtenParts(body, isEnabled, path) };
	return { title, ...parseClosed(closed, `${path}: Section "${title}"`), parts: writtenParts(body.replace(CLOSED_LINE, ''), isEnabled, path) };
}

/** The time of writing comes last, whatever was added since it was read. */
const renderHeader = ({ updated, ...header }: TaskHeader): string => `---\n${stringify({ ...header, ...(updated && { updated }) }).trimEnd()}\n---`;

/** The text of a record with `header` in place of its own, and every Section as it is. */
export const withHeader = (text: string, header: TaskHeader): string => text.replace(/^---\r?\n[\s\S]*?\n---/, () => renderHeader(header));

export function renderRecord(record: Omit<TaskRecord, 'id' | 'path'>): string {
	const blocks = [renderHeader(record.header), ...renderLive(record.live)];
	blocks.push(...record.sections.map(renderSection));
	if (record.close) blocks.push(`${CLOSE_HEADING}\n\n${renderParts(record.close)}`);
	return `${blocks.join('\n\n')}\n`;
}

export function parseRecord(text: string, path: string, id: string): TaskRecord {
	const match = /^---\n([\s\S]*?)\n---\n?([\s\S]*)$/.exec(text.replace(/\r\n/g, '\n'));
	if (!match) throw new KalfaError(`${path}: a Task Record starts with a --- YAML header ---`);
	const header = parseVersioned(match[1]!, path, taskRecordFormat);
	const record: TaskRecord = { id, path, header, sections: [] };
	// Parts were checked when written; reading accepts any Module part, so a
	// Module turned off later does not make old records unreadable.
	const anyModule = () => true;
	const blocks = match[2]!.split(/^(?=## )/m).filter((block) => block.trim());
	for (const block of blocks) {
		const [heading = '', ...rest] = block.split('\n');
		const body = rest.join('\n');
		const live = heading.slice('## '.length).trim();
		if (isLivePart(live)) record.live = withPart(record.live ?? noLive(), live, fromRecordText(body));
		else if (heading.startsWith(SECTION_HEADING)) {
			record.sections.push(parseSection(heading.slice(SECTION_HEADING.length).trim(), body, anyModule, path));
		} else if (heading.trim() === CLOSE_HEADING) {
			record.close = writtenParts(body, anyModule, path, CLOSE_PARTS);
		} else {
			throw new KalfaError(`${path}: unexpected heading '${heading.trim()}'`);
		}
	}
	return record;
}

const firstLine = (text: string | undefined) => text?.split('\n').find((line) => line.trim())?.trim();

/** The Next part that tells where the Task stands: the close's, else the last Section's. */
export const nextPart = (record: TaskRecord): string | undefined => record.close?.get('Next') ?? record.sections.at(-1)?.parts.get('Next');

/** The first step that is not done. */
const openStep = ({ live }: TaskRecord): string | undefined => live?.steps.find(({ done }) => !done)?.text;

/** What comes next in one line: the first open step, else the first line of the Next part; `undefined` before one is written. */
export const nextLine = (record: TaskRecord): string | undefined => openStep(record) ?? firstLine(nextPart(record));

/** The most characters of each text of a Task in a view that tells where that one Task stands, and in a list of several. */
export const SHORT_MAX = 600;
export const LISTED_MAX = 240;

/** A Task in a few lines: each text is one line, cut where it is too long. */
export interface TaskInShort {
	goal: string;
	doneWhen?: string;
	next?: string;
}

/**
 * The goal, the finish line and the Next step for a view that only points at
 * the Task, each at most `max` characters: a goal can be a page long, and a
 * harness cuts a report that is too long. The brief has them whole.
 */
export function taskInShort(record: TaskRecord, max = SHORT_MAX): TaskInShort {
	const short = (text: string | undefined) => (text ? oneLine(text, max) : undefined);
	return { goal: oneLine(record.header.goal, max), doneWhen: short(record.header['done-when']), next: short(nextLine(record)) };
}

/** The few lines the user reads after /clear: what was done, where the work stands, what is next. */
export function fewLines(record: TaskRecord): string {
	const { sections } = record;
	const { goal, doneWhen, next } = taskInShort(record);
	const last = sections.at(-1);
	const steps = record.live?.steps.length ? stepsDone(record.live) : undefined;
	const state = last ? `${last.title}: ${firstLine(last.parts.get('Found')) ?? firstLine(last.parts.get('Done')) ?? 'nothing recorded'}` : undefined;
	return [
		`Task ${record.id}: ${goal}`,
		...(doneWhen ? [`  Done when: ${doneWhen}`] : []),
		`  Done: ${sections.length ? sections.map((s) => s.title).join('; ') : 'no Section closed yet'}`,
		...(steps ? [`  Steps: ${steps}`] : []),
		...(state ? [`  State: ${state}`] : []),
		`  Next: ${next ?? 'not recorded'}`,
	].join('\n');
}

const cutPart = (text: string, max: number): string => (text.length > max ? `${cutText(text, max - 2)} …` : text);

/**
 * The short view a fresh session reads to go on with the Task. `more` is what the record alone does not say, the state of the parts and a last Section of another machine: `briefOf` (modules/planner/parts.ts) reads them and is what a command or a handler calls.
 * With `max`, each text of the record has at most that many characters.
 */
export function briefView(record: TaskRecord, more: readonly string[] = [], max = Number.POSITIVE_INFINITY): string {
	const { header, sections } = record;
	const cut = (text: string) => cutPart(text, max);
	const last = sections.at(-1);
	const lines = [`Task ${record.id}: ${cut(header.goal)} (${header.status}${header.plan ? `; Plan ${header.plan}` : ''})`];
	if (header['done-when']) lines.push(`Done when: ${cut(header['done-when'])}`);
	if (header.kind) lines.push(`Kind of work: ${header.kind}`);
	if (header.mode) lines.push(`Mode: ${header.mode}${header.end ? `; ${verdictWords(record)}` : ', so its session asks the user nothing and closes with one of the three ends and a debrief'}`);
	if (header.thread) lines.push(`Request thread: ${header.thread} (kalfa agents request show ${header.thread}); the Task's close reports there`);
	if (header.starter) lines.push(`Started by ${sessionWords(header.starter)}; the Task's close reports there`);
	lines.push(`Record: ${record.path}`, ...more);
	lines.push(...liveLines(record.live, max).flatMap((text) => ['', text]));
	if (sections.length) lines.push(...(isEmptyLive(record.live) ? [] : ['']), `Sections closed: ${cut(sections.map((s) => s.title).join('; '))}`);
	if (last?.parts.get('Found')) lines.push('', `Found in "${last.title}":`, cut(last.parts.get('Found')!));
	const remember = sections.flatMap((s) => (s.parts.get(REMEMBER_PART) ? [s.parts.get(REMEMBER_PART)!] : []));
	if (remember.length) lines.push('', `${REMEMBER_PART}:`, cut(remember.join('\n')));
	lines.push('', `Next: ${cut(nextPart(record) ?? openStep(record) ?? 'not recorded')}`);
	return lines.join('\n');
}

/** The longest compact focus; the harness's own limit is larger, and its summary needs room for the rest. */
export const COMPACT_FOCUS_MAX = 6000;
/** The most characters of the Next part and of the Section titles in it. */
const FOCUS_NEXT_MAX = 2000;
const FOCUS_TITLES_MAX = 1000;

/**
 * What a context summary must keep so the session goes on with the Task: the
 * goal, the finish line, the Decisions of the Sections (the newest first when
 * they do not all fit) and the next step. A long text is cut: the session gets
 * the brief again after the compaction.
 */
export function compactFocus(record: TaskRecord): string {
	const { sections } = record;
	const { goal, doneWhen } = taskInShort(record);
	const head = [
		`This session works on kalfa Task ${record.id} (record: ${record.path}). Keep these in the summary, word for word where you can:`,
		`- Goal: ${goal}`,
		...(doneWhen ? [`- Done when: ${doneWhen}`] : []),
		...(record.header.mode ? [`- Mode: ${record.header.mode}, so the session asks the user nothing`] : []),
		...(sections.length ? [`- Sections closed: ${cutPart(sections.map((s) => s.title).join('; '), FOCUS_TITLES_MAX)}`] : []),
	];
	const next = `- Next: ${cutPart(nextPart(record) ?? openStep(record) ?? 'not recorded; keep the step the session was on', FOCUS_NEXT_MAX)}`;
	const live = isEmptyLive(record.live) ? [] : ['- The live part of its record (steps, decisions, questions, files) loads again by itself; leave it out.'];
	const tail = [...live, next, 'Keep also what the Next step needs that the record does not hold: the files changed since the last Section, the commands run and their results, and open questions to the user.'];

	const decisions = recentDecisions(sections, COMPACT_FOCUS_MAX - [...head, ...tail].join('\n').length - 30);
	return [...head, ...(decisions.length ? ['- Decisions:', ...decisions] : []), ...tail].join('\n');
}

/**
 * The Decisions of the newest Sections that fit in `room` characters (and at
 * most `sections` of them), printed oldest first: `  <title>:` and the text
 * indented below it.
 */
export function recentDecisions(sections: readonly Section[], room: number, max = Infinity): string[] {
	const entries: string[] = [];
	for (const section of [...sections].reverse()) {
		const text = section.parts.get('Decisions');
		if (!text) continue;
		const entry = `  ${section.title}:\n${text.replace(/^/gm, '    ')}`;
		if (entry.length + 1 > room || entries.length >= max) break;
		entries.unshift(entry);
		room -= entry.length + 1;
	}
	return entries;
}
