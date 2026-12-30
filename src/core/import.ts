// What another program kept before kalfa did, in one document (docs/contract.md):
// Tasks, rules, Memory records and Notes, each with the times it had there. What
// has an id that is there already stays as it is, so an import that stopped, or
// that brings something new, can run again.
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { z } from 'zod';
import { KalfaError } from './errors.ts';
import { type Layer, projectKey, projectLayerOfKey, recordFiles, scanLayer } from './memory/home.ts';
import { homeOfKey, personalLayers, placeOf } from './memory/homes.ts';
import { checkHeader, type MemoryRecord, NEW_RECORD_TYPES, recordId } from './memory/record.ts';
import { scanNotes } from './planner/note-files.ts';
import { everyPlace } from './planner/note-places.ts';
import { applyChanges } from './planner/note-store.ts';
import { faultsOf, longText, NOTE_STATES, projectKeyField } from './planner/note.ts';
import { loadProject, markFolder } from './project.ts';
import { checkPackRule, commitPack, type PackRule, type RuleLimits, scanPack } from './rules/pack.ts';
import { noLive, STEPS, withPart } from './task-live.ts';
import { branchFields, type TaskRecord, taskIdOf } from './task-record.ts';
import { addRecords, addRecordsOf, liveAndArchivedIdsOf, taskIdsOf } from './task-store.ts';

/** The day that a time is on here. */
const dayOf = (time: string): string => new Date(time).toLocaleDateString('sv-SE');

const time = z.iso.datetime({ offset: true }).transform((at) => new Date(at).toISOString());

const where = {
	/** The folder of its project on this machine. */
	folder: z.string().min(1).optional(),
	/** The key of its project, for one that this machine has no folder of. */
	project: projectKeyField.optional(),
};

const task = z
	.object({
		...where,
		id: z.string().min(1),
		goal: longText,
		doneWhen: longText.optional(),
		status: z.enum(['open', 'closed']),
		started: time,
		updated: time.optional(),
		closed: time.optional(),
		branches: z.array(z.string().min(1)).default([]),
		steps: z.array(z.object({ text: longText, done: z.boolean() })).default([]),
		decisions: z.string().default(''),
		questions: z.string().default(''),
		files: z.string().default(''),
		notes: z.string().default(''),
		/** What came of it. */
		result: longText.optional(),
	})
	.refine(({ folder, project }) => folder || project, 'a Task names the folder or the key of its project');

/** A rule in its first line, with its reasons after it; one without a project is for every project. */
const rule = z.object({ ...where, id: recordId, text: longText });

const record = z.object({ ...where, id: recordId, type: z.enum(NEW_RECORD_TYPES).default('fact'), summary: longText, body: z.string().default(''), created: time });

const note = z.object({ ...where, id: z.string().min(1), title: longText, words: longText.optional(), state: z.enum(NOTE_STATES), made: time, result: longText.optional() });

const importSchema = z.object({
	protocol: z.literal(1),
	/** The program that it comes from, as the history names it. */
	from: z.string().regex(/^[a-z0-9][a-z0-9-]*$/, 'a name is lower-case letters, digits and dashes'),
	tasks: z.array(task).default([]),
	rules: z.array(rule).default([]),
	records: z.array(record).default([]),
	notes: z.array(note).default([]),
});

export type ImportDocument = z.infer<typeof importSchema>;
type Where = { folder?: string; project?: string };

export type ImportKind = 'task' | 'rule' | 'record' | 'note';

export interface ImportItem {
	kind: ImportKind;
	id: string;
	/** `personal`, or the key of its project. */
	layer: string;
}

export interface ImportReport {
	added: ImportItem[];
	/** What has the id of something that is there already. */
	there: ImportItem[];
	/** What cannot come, with the reason. */
	left: (ImportItem & { why: string })[];
}

export function parseImport(text: string): ImportDocument {
	let data: unknown;
	try {
		data = JSON.parse(text);
	} catch {
		throw new KalfaError('the document to import on stdin is not valid JSON');
	}
	const checked = importSchema.safeParse(data);
	if (!checked.success) throw new KalfaError(`the document to import: ${faultsOf(checked.error)}`);
	return checked.data;
}

/** The items in groups by what `name` gives for each, in their order. */
function grouped<T>(items: readonly T[], name: (item: T) => string): T[][] {
	const groups = new Map<string, T[]>();
	for (const item of items) groups.set(name(item), [...(groups.get(name(item)) ?? []), item]);
	return [...groups.values()];
}

function recordOf(given: ImportDocument['tasks'][number]): Omit<TaskRecord, 'path'> {
	const { goal, doneWhen, status, started, closed = given.updated ?? started, branches, steps, decisions, questions, files, notes, result } = given;
	const live = [['Decisions', decisions], ['Questions', questions], ['Files', files], ['Notes', notes]] as const;
	return {
		id: taskIdOf(given.id),
		header: {
			schema: 1,
			goal: goal.trim(),
			...branchFields(branches),
			...(doneWhen && { 'done-when': doneWhen.replace(/\s+/g, ' ').trim() }),
			status,
			started: dayOf(started),
			'started-at': started,
			// Whatever it found went where that program put it.
			...(status === 'closed' && { closed: dayOf(closed), 'closed-at': closed, reconciled: dayOf(closed) }),
			updated: given.updated ?? closed,
		},
		live: live.reduce((all, [part, text]) => withPart(all, part, text), withPart(noLive(), STEPS, steps.map(({ text, done }) => `- [${done ? 'x' : ' '}] ${text.replace(/\s+/g, ' ').trim()}`).join('\n'))),
		sections: [],
		...(status === 'closed' && { close: new Map([['Done', result ?? 'Closed.']]) }),
	};
}

/** One import: what it brings, what is there, and unless it is a trial, the writes. */
class Import {
	readonly report: ImportReport = { added: [], there: [], left: [] };
	private readonly from: string;
	private readonly env: NodeJS.ProcessEnv;
	private readonly isTrial: boolean;
	/** The key of the project in each folder, which git is asked for once. */
	private readonly keys = new Map<string, string>();

	constructor(from: string, env: NodeJS.ProcessEnv, isTrial: boolean) {
		this.from = from;
		this.env = env;
		this.isTrial = isTrial;
	}

	/** The key of the project that something is of; none for what is of every project. */
	private keyOf({ folder, project }: Where): string | undefined {
		if (!folder || !existsSync(folder)) return project;
		const key = this.keys.get(folder) ?? projectKey(loadProject(folder)?.root ?? folder);
		this.keys.set(folder, key);
		return key;
	}

	/** The layer of its project, in the home of that, or the Personal layer that is written outside every repository (ADR 0004). */
	private layerOf(item: Where): Layer {
		const key = this.keyOf(item);
		return key ? projectLayerOfKey(homeOfKey(this.env, key), key) : personalLayers(placeOf(this.env, undefined)).at(-1)!;
	}

	/** The items that have a place, with the others in the report. */
	private placed<T extends Where & { id: string }>(kind: ImportKind, items: readonly T[]): T[] {
		return items.filter((item) => {
			const isLost = item.folder !== undefined && !this.keyOf(item);
			if (isLost) this.report.left.push({ kind, id: item.id, layer: '', why: `its folder ${item.folder} is not there` });
			return !isLost;
		});
	}

	/** The items that are new, by the ids that are there. */
	private fresh<T extends { id: string }>(kind: ImportKind, layer: string, items: readonly T[], taken: ReadonlySet<string>): T[] {
		const isNew = (item: T, at: number) => !taken.has(item.id) && items.findIndex(({ id }) => id === item.id) === at;
		for (const [at, item] of items.entries()) this.report[isNew(item, at) ? 'added' : 'there'].push({ kind, id: item.id, layer });
		return items.filter(isNew);
	}

	tasks(given: ImportDocument['tasks']): void {
		for (const group of grouped(this.placed('task', given), (item) => this.keyOf(item)!)) {
			const first = group[0]!;
			const folder = first.folder && existsSync(first.folder) ? first.folder : undefined;
			const layer = this.layerOf(first);
			const taken = folder ? taskIdsOf(loadProject(folder)?.root ?? folder, this.env) : liveAndArchivedIdsOf(layer);
			const records = this.fresh('task', this.keyOf(first)!, group.map(recordOf), new Set(taken));
			if (this.isTrial || !records.length) continue;
			const what = `import: ${records.length} Tasks of ${this.from}`;
			if (folder) addRecords((loadProject(folder) ?? markFolder(folder)).root, records, this.env, what);
			else addRecordsOf(layer, records, what);
		}
	}

	/** Rules and records of one home go in one commit, so a person can take them back together. */
	learned(rules: ImportDocument['rules'], records: ImportDocument['records'], limits: RuleLimits): void {
		const all = [...this.placed('rule', rules).map((given) => ({ given, rule: given })), ...this.placed('record', records).map((given) => ({ given, record: given }))];
		for (const group of grouped(all, ({ given }) => this.layerOf(given).home)) {
			const packs: { layer: Layer; write: PackRule[] }[] = [];
			const texts: { layer: Layer; record: MemoryRecord }[] = [];
			for (const one of grouped(group, ({ given }) => this.layerOf(given).label)) {
				const layer = this.layerOf(one[0]!.given);
				const newRules = this.fresh('rule', layer.label, one.flatMap((each) => ('rule' in each ? [each.rule] : [])), new Set(scanPack(layer).rules.map(({ id }) => id)));
				const taken = new Set(scanLayer(layer).records.map(({ id }) => id));
				const newRecords = this.fresh('record', layer.label, one.flatMap((each) => ('record' in each ? [each.record] : [])), taken);
				packs.push({ layer, write: newRules.map((each) => ruleOf(each, limits)) });
				const reasons = newRules.filter(({ id, text }) => text.trim().length > limits.ruleChars && !taken.has(id)).map(({ id, text }) => ({ id, summary: firstLine(text), body: text.trim().split('\n').slice(1).join('\n').trim(), type: 'fact' as const, created: new Date().toISOString() }));
				texts.push(...[...newRecords, ...reasons].map((each) => ({ layer, record: memoryRecordOf(each) })));
			}
			const count = packs.reduce((sum, { write }) => sum + write.length, 0);
			if (!this.isTrial && count + texts.length) commitPack(packs, `import: ${count} rules and ${texts.length} records of ${this.from}`, { write: recordFiles(texts) });
		}
	}

	notes(given: ImportDocument['notes']): void {
		for (const { folder, project, id: name, title, words, state, made, result } of this.placed('note', given)) {
			const key = this.keyOf({ folder, project });
			const here = placeOf(this.env, key);
			// The id of a Note does not give its title away.
			const id = createHash('sha256').update(`${this.from} ${key ?? ''} ${name}`).digest('hex').slice(0, 8);
			const taken = scanNotes(everyPlace(this.env, here)).notes.some(({ value }) => value.id === id);
			this.report[taken ? 'there' : 'added'].push({ kind: 'note', id: name, layer: key ?? 'personal' });
			if (taken || this.isTrial) continue;
			const add = { id, title: title.replace(/\s+/g, ' ').trim(), ...(words && { words: [{ text: words, written: made }] }), state, ...(result && { result }), ...(key ? { key } : { layer: 'personal' as const }) };
			applyChanges({ env: this.env, here, operator: true, now: new Date(made) }, [{ add }]);
		}
	}
}

const firstLine = (text: string): string => text.trim().split('\n', 1)[0]!.trim();

/** A rule that is too long to load in every session loads in its first line, and the rest is a record of the same id. */
const ruleOf = ({ id, text }: ImportDocument['rules'][number], limits: RuleLimits): PackRule =>
	checkPackRule({ id, form: 'always', text: text.trim().length > limits.ruleChars ? `${firstLine(text)}\n\nMore on it: \`kalfa memory show ${id}\`.` : text }, limits);

const memoryRecordOf = ({ id, summary, body, type, created }: { id: string; summary: string; body: string; type: ImportDocument['records'][number]['type']; created: string }): MemoryRecord => ({
	id,
	header: checkHeader({ schema: 1, type, status: 'active', summary: summary.replace(/\s+/g, ' ').trim(), created: dayOf(created), confirmed: dayOf(created) }),
	body: body.trim(),
});

/** Brings the document in, or with `isTrial` says only what that would do. */
export function importAll(document: ImportDocument, limits: RuleLimits, env: NodeJS.ProcessEnv, isTrial: boolean): ImportReport {
	const one = new Import(document.from, env, isTrial);
	one.tasks(document.tasks);
	one.learned(document.rules, document.records, limits);
	one.notes(document.notes);
	return one.report;
}
