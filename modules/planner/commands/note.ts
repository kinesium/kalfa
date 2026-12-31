// `kalfa planner note`: the Notes (ADR 0006), for people, agents and booster. What a
// change may do is the store's to say (src/core/planner); here are the options,
// and what is printed. An agent's shell refuses --operator (the planner Module);
// without it the store refuses what is the user's alone.
import { resolve } from 'node:path';
import { KalfaError } from '../../../src/core/errors.ts';
import { thisMachine } from '../../../src/core/machine-name.ts';
import { isShared, type Place, placeOfProject } from '../../../src/core/memory/homes.ts';
import { type Tell, tellsOf } from '../../../src/core/mode-in-work.ts';
import { isClosed, nameOfNote, newNoteId, type Note, NOTE_STATES, type NoteState } from '../../../src/core/planner/note.ts';
import { checkChange, type NoteChange, type NoteSet, parseChanges } from '../../../src/core/planner/note-changes.ts';
import { formOf, type Kept, type NoteScan, scanNotes } from '../../../src/core/planner/note-files.ts';
import { everyPlace, folderPlace, NOTE_LAYERS, type NotePlace, sessionPlaces } from '../../../src/core/planner/note-places.ts';
import { applyChanges, type ChangeRun, type Conflict, type Outcome } from '../../../src/core/planner/note-store.ts';
import { REPLIES, waitingReply } from '../../../src/core/planner/reply.ts';
import { loadProject } from '../../../src/core/project.ts';
import { isConversation } from '../../../src/core/session-env.ts';
import { WORK_KINDS } from '../../../src/core/work-kind.ts';
import { WORK_MODES } from '../../../src/core/work-mode.ts';
import { choiceOf, type Command, commandGroup, parseCommandArgs, UsageError } from '../../../src/cli/command.ts';
import type { Io } from '../../../src/cli/io.ts';
import { JSON_SCHEMA, jsonOption, printJson } from '../../../src/cli/json.ts';
import { noteConflictJson, noteFolderJson, noteJson, topicJson } from '../json.ts';
import { layerFor } from '../../../src/cli/layers.ts';
import { migrateCommand } from './note-migrate.ts';

/** A change was made on an old state, so nothing was written. */
const CONFLICT = 3;

const NAME = 'kalfa planner note';

const layerOption = { layer: { type: 'string' } } as const;
const operatorOption = { operator: { type: 'boolean' } } as const;
/** What `add` and `change` can set. An empty text takes a field away. */
const fieldOptions = {
	title: { type: 'string' },
	goal: { type: 'string' },
	'done-when': { type: 'string' },
	kind: { type: 'string' },
	mode: { type: 'string' },
	topic: { type: 'string' },
	when: { type: 'string' },
	state: { type: 'string' },
	task: { type: 'string' },
	'task-project': { type: 'string' },
} as const;
type FieldValues = { [Option in keyof typeof fieldOptions]?: string };

const LAYER_CHOICES = [...NOTE_LAYERS, 'agent'] as const;
type LayerChoice = (typeof LAYER_CHOICES)[number];

/** Where the session stands, and the places that it sees. */
interface Seen {
	here: Place;
	places: NotePlace[];
	inRepository: boolean;
	/** Whether it may write to both homes: the user or booster, outside every repository. */
	everyHome: boolean;
	/** The layer of a new Note that names none. */
	newLayer: LayerChoice;
}

function seenFrom(io: Io): Seen {
	const project = loadProject(io.cwd);
	const here = placeOfProject(io.env, project);
	return {
		here,
		places: sessionPlaces(io.env, project),
		inRepository: project !== undefined,
		everyHome: !project && !isConversation(io.env),
		newLayer: project ? 'project' : here.kind === 'shared' ? 'personal' : 'machine',
	};
}

/** What a layer by its name sets: the project of the directory, or of the session's Agent, by its key. */
function placeSet(io: Io, layer: LayerChoice): Pick<NoteSet, 'key' | 'layer'> {
	if (layer === 'machine') return { layer, key: null };
	if (layer === 'personal') return { layer };
	return { key: layerFor(io, layer).label };
}

/** Where --to moves a Note: a layer by its name, or a project by its key, since a session that reads both homes is in no Shared project. */
const moveSet = (io: Io, to: string): Pick<NoteSet, 'key' | 'layer'> => (to.includes('/') ? { key: to } : placeSet(io, choiceOf('to', to, LAYER_CHOICES)!));

const inLayer = (io: Io, places: readonly NotePlace[], layer: LayerChoice | undefined): NotePlace[] => {
	if (layer === undefined) return [...places];
	if (layer === 'personal' || layer === 'machine') return places.filter((place) => place.layer === layer);
	const { label } = layerFor(io, layer);
	return places.filter(({ key }) => key === label);
};

const textOrNone = (value: string | undefined): string | null | undefined => (value === undefined ? undefined : value.trim() || null);

function fieldsOf(values: FieldValues): NoteSet {
	const task = textOrNone(values.task);
	const mode = choiceOf('mode', values.mode, WORK_MODES);
	if (values['task-project'] !== undefined && !task) throw new UsageError('--task-project is the project of the Task that --task names');
	return {
		title: textOrNone(values.title),
		goal: textOrNone(values.goal),
		doneWhen: textOrNone(values['done-when']),
		kind: values.kind === '' ? null : choiceOf('kind', values.kind, WORK_KINDS),
		mode: mode === 'guided' ? null : mode,
		topic: textOrNone(values.topic),
		condition: textOrNone(values.when),
		state: choiceOf('state', values.state, NOTE_STATES),
		task: task ? { id: task, ...(values['task-project'] !== undefined && { key: values['task-project'] }) } : task === null ? null : undefined,
	};
}

function noteLine({ value, place }: Kept<Note>, withLayer = false): string {
	const about = [value.state, value.made.at.slice(0, 10), ...(value.kind ? [`kind ${value.kind}`] : []), ...(value.mode ? [value.mode.is] : []), ...(withLayer ? [place.label] : [])].join(', ');
	return `- ${value.id} (${about}): ${nameOfNote(value)}${value.task ? `\n  Task: ${value.task.id}${value.task.key ? ` (${value.task.key})` : ''}` : ''}${value.condition ? `\n  when: ${value.condition}` : ''}`;
}

/** The whole Note, for a person. What only the board knows is named and not shown: no one but booster reads it. */
function noteText(kept: Kept<Note>): string {
	const { value, version, place } = kept;
	const { mode, words = [], title, body, goal, doneWhen, kind, topic, condition, yours, task, ready, closed, made, booster } = value;
	const reply = waitingReply(value);
	const facts: [string, string | undefined][] = [
		['State', value.state],
		['Kind of work', kind],
		['Mode', mode && `${mode.is} since ${mode.at}${mode.machine ? ` on ${mode.machine}` : ''}, its text as of ${mode.changed}`],
		['When', condition],
		['Topic', topic],
		['Task', task && `${task.id}${task.key ? ` (${task.key})` : ''}`],
		['Reply', reply && `${reply.is}, which waits for its start since ${reply.written}`],
		['Ready', ready && `${ready.at}${ready.machine ? ` on ${ready.machine}` : ''}`],
		['Closed', closed && `${closed.at}${closed.result ? `: ${closed.result}` : ''}`],
		['Made', `${made.at}${made.machine ? ` on ${made.machine}` : ''}`],
		["The user's", yours?.join(', ')],
		['For the board', booster && Object.keys(booster).filter((field) => field !== 'schema').join(', ')],
		['Version', version],
	];
	const parts: [string, string | undefined][] = [...words.map(({ text, written }): [string, string] => [`Words of ${written}`, text]), ['Body', body], ['Goal', goal], ['Done when', doneWhen]];
	return [
		`${value.id} (${place.label})${title ? `: ${title}` : ''}`,
		facts.flatMap(([name, fact]) => (fact ? [`${name}: ${fact}`] : [])).join('\n'),
		...parts.flatMap(([name, part]) => (part ? [`${name}:\n${part}`] : [])),
	].join('\n\n');
}

/** A conflict, for a person. */
function conflictText({ why, note, topic }: Conflict): string {
	if (why === 'gone') return 'is gone';
	if (why === 'home') return 'would land in another Memory home than the change expects';
	return `changed since that version (now ${(note ?? topic)!.version})`;
}

/** Says what the changes conflict with, and gives the exit code. */
function printConflicts(io: Io, conflicts: readonly Conflict[], json: boolean | undefined): number {
	if (json) printJson(io, { conflicts: conflicts.map(noteConflictJson) });
	else for (const conflict of conflicts) io.err(`${NAME}: ${conflict.id} ${conflictText(conflict)}; nothing was written`);
	return CONFLICT;
}

type Made = Exclude<Outcome, { conflicts: unknown }>;

/** What the sessions have to hear whose work the change made guided; no key where there is nothing. */
function tellIn(io: Io, { unmarked }: Made): { tell?: Tell[] } {
	const tell = unmarked.flatMap((task) => tellsOf(task, io.env));
	return tell.length ? { tell } : {};
}

const tellLines = ({ tell = [] }: { tell?: Tell[] }): string[] => tell.map(({ task }) => `Task ${task} is guided from now on; its session learns it when you tell it, or at its next start, section close or Task close`);

/** Prints the one Note that `add` or `change` made. */
function printNote(io: Io, outcome: Outcome, json: boolean | undefined): number {
	if ('conflicts' in outcome) return printConflicts(io, outcome.conflicts, json);
	const [kept] = outcome.notes;
	const tell = tellIn(io, outcome);
	if (json) printJson(io, { note: noteJson(kept!), ...tell });
	else io.out([`${kept!.value.id} is ${kept!.value.state} (${kept!.place.label}): ${kept!.path}`, ...tellLines(tell)].join('\n'));
	return 0;
}

function findNote(scan: NoteScan, id: string): Kept<Note> | undefined {
	const fault = scan.faults.find((one) => one.id === id);
	if (fault) throw new KalfaError(`${id} cannot be read: ${fault.why}`);
	const found = scan.notes.filter(({ value }) => value.id === id);
	if (found.length > 1) throw new KalfaError(`${id} is in several places (${found.map(({ place }) => place.label).join(', ')}): name one with --layer`);
	return found[0];
}

/** The Note `id`: in the layer that is named, else in what the session sees, else anywhere it may read. */
function noteNamed(io: Io, { here, places }: Seen, id: string, layer: LayerChoice | undefined): Kept<Note> {
	const found = findNote(scanNotes(inLayer(io, places, layer)), id) ?? (layer === undefined ? findNote(scanNotes(everyPlace(io.env, here)), id) : undefined);
	if (!found) throw new KalfaError(`no Note ${id}${layer ? ` in the ${layer} layer` : ''} here (${NAME} list --all)`);
	return found;
}

function oneId(positionals: readonly string[]): string {
	const [id, ...extra] = positionals;
	if (!id || extra.length) throw new UsageError('give the id of one Note');
	return id;
}

const runOf = (io: Io, { here, places }: Seen, operator: boolean | undefined): ChangeRun => ({ env: io.env, here, operator: operator === true, first: places });

/** What stands in the way of a Note in these places that nobody sees otherwise. */
const leftBehind = (io: Io, places: readonly NotePlace[]): string[] =>
	places.filter(({ key, shared }) => key !== undefined && !shared && isShared(io.env, key)).map(({ key }) => `${key} is on the sync list, but its Notes are still in the Local home; run kalfa sync add in that repository`);

/** Whether the change takes the Note from this machine into the Shared home. */
const leavesMachine = (io: Io, { place }: Kept<Note>, { key }: NoteSet): boolean => !place.shared && typeof key === 'string' && isShared(io.env, key);

/** The options, checked as a change of a document is; what was not given has no key there. */
const checked = (change: object): NoteChange => checkChange(JSON.parse(JSON.stringify(change)));

function jsonIn(text: string): unknown {
	try {
		return JSON.parse(text);
	} catch {
		// The parser's own message quotes the text.
		throw new KalfaError('the document of changes on stdin is not valid JSON');
	}
}

const addCommand: Command = {
	name: 'add',
	audience: 'agent',
	summary: 'Write down work that is no Task yet',
	usage: '[--layer project|personal|agent|machine] [--title "<one line>"] [--state inbox|deferred] [--when "<what brings it back>"] [--goal …] [--done-when …] [--kind small|screen|structure|direction|research] [--topic <id>] [--task <id> [--task-project <key>]] [--id <id>] [--json]   (the body on stdin; for the user alone: --operator with --state ready, --mode autonomous or --words "<their words>")',
	options: [['--task', 'the Task that works on the Note; what a Task finds gets no --task']],
	async run(args, io) {
		const { values } = parseCommandArgs(args, { ...layerOption, ...operatorOption, ...jsonOption, ...fieldOptions, id: { type: 'string' }, words: { type: 'string' } });
		const seen = seenFrom(io);
		const layer = choiceOf('layer', values.layer, LAYER_CHOICES) ?? seen.newLayer;
		const fields = fieldsOf(values);
		if (fields.state && isClosed(fields.state)) throw new UsageError('a new Note is inbox, deferred or ready; close it with change');
		const words = textOrNone(values.words);
		const body = textOrNone(await io.stdin('optional')) ?? undefined;
		const add = { id: values.id ?? newNoteId(), ...fields, ...placeSet(io, layer), ...(words && { words: [{ text: words }] }), body };
		return printNote(io, applyChanges(runOf(io, seen, values.operator), [checked({ add })]), values.json);
	},
};

/** The user's reply to the Task of the Note, by the options. */
function replySet(values: { reply?: string; words?: string }): Pick<NoteSet, 'reply'> {
	const is = choiceOf('reply', values.reply, REPLIES);
	const text = textOrNone(values.words) ?? undefined;
	if (!is && values.words !== undefined) throw new UsageError('--words is the text of a reply here: give --reply go-on or --reply undo with it');
	if (is === 'go-on' && !text) throw new UsageError('a go-on says what the user wants: --words "<their words>"');
	return is ? { reply: { is, text } } : {};
}

const changeCommand: Command = {
	name: 'change',
	audience: 'agent',
	summary: 'Set fields of a Note, close it, or move it',
	usage: '<id> [the fields of add; "" takes one away] [--mode guided] [--body (on stdin)] [--state done|dropped --result "<what came of it, or why not>"] [--to <layer>|<project key>] [--base <version>] [--layer …] [--json]   (for the user alone: --operator, for --state ready, --mode autonomous, --reply go-on|undo [--words "<their words>"] to its Task that has ended, what they gave it, and a move between this machine and the Shared home)',
	async run(args, io) {
		const { values, positionals } = parseCommandArgs(args, { ...layerOption, ...operatorOption, ...jsonOption, ...fieldOptions, to: { type: 'string' }, body: { type: 'boolean' }, result: { type: 'string' }, base: { type: 'string' }, reply: { type: 'string' }, words: { type: 'string' } }, true);
		const id = oneId(positionals);
		const seen = seenFrom(io);
		const layer = choiceOf('layer', values.layer, LAYER_CHOICES);
		const set: NoteSet = { ...fieldsOf(values), result: textOrNone(values.result), ...(values.to !== undefined && moveSet(io, values.to)), ...(values.body && { body: textOrNone(await io.stdin()) }), ...replySet(values) };
		if (set.state && isClosed(set.state) && !set.result) throw new UsageError(`give --result "<${set.state === 'done' ? 'what came of it, such as the Plan or the Task that it became' : 'why it will not be done'}>"`);
		if (!Object.values(set).some((value) => value !== undefined)) throw new UsageError('name a field to change');
		const note = noteNamed(io, seen, id, layer);
		// The user moves a Note between the homes from outside every repository, the one place that reads both and is in none.
		const run = { ...runOf(io, seen, values.operator), first: [note.place], everyHome: values.operator === true && seen.everyHome };
		if (values.base === undefined && values.operator && leavesMachine(io, note, set)) {
			io.out(noteText(note));
			throw new KalfaError(`${id} would go to every machine that syncs, with the whole text above${note.value.booster ? ' and what it holds for the board' : ''}; when that is right, run the same with --base ${note.version}`);
		}
		return printNote(io, applyChanges(run, [checked({ change: id, base: values.base, set })]), values.json);
	},
};

/** The places, with those of the named folders among them, and which folders belong to each, by the folder of its Notes. */
function withFolders(io: Io, here: Place, places: readonly NotePlace[], names: readonly string[]): { places: NotePlace[]; foldersOf: ReadonlyMap<string, string[]> } {
	const all = [...places];
	const foldersOf = new Map<string, string[]>();
	for (const folder of new Set(names.map((name) => resolve(io.cwd, name)))) {
		const place = folderPlace(io.env, here, folder);
		if (!all.some(({ dir }) => dir === place.dir)) all.push(place);
		foldersOf.set(place.dir, [...(foldersOf.get(place.dir) ?? []), folder]);
	}
	return { places: all, foldersOf };
}

const listCommand: Command = {
	name: 'list',
	audience: 'person',
	summary: 'The open Notes',
	usage: '[--state <state>] [--all] [--layer …] [--everywhere] [--folder <path>]… [--json]   (--folder: also the Notes of the project in that folder, and their place)',
	async run(args, io) {
		const { values } = parseCommandArgs(args, { ...layerOption, ...jsonOption, state: { type: 'string' }, all: { type: 'boolean' }, everywhere: { type: 'boolean' }, folder: { type: 'string', multiple: true } });
		const state = choiceOf('state', values.state, NOTE_STATES);
		const layer = choiceOf('layer', values.layer, LAYER_CHOICES);
		const { here, places: near } = seenFrom(io);
		const { places, foldersOf } = withFolders(io, here, inLayer(io, values.everywhere ? everyPlace(io.env, here) : near, layer), values.folder ?? []);
		const scan = scanNotes(places);
		const wanted = (one: NoteState) => (state ? one === state : values.all === true || !isClosed(one));
		const notes = scan.notes.filter(({ value }) => wanted(value.state));
		const problems = [...scan.faults.map(({ why }) => why), ...leftBehind(io, places)];
		if (values.json) {
			const forms = new Map([...new Set(places.map(({ home }) => home))].map((home) => [home, formOf(home)]));
			printJson(io, { machine: thisMachine(io.env), notes: notes.map(noteJson), topics: scan.topics.map(topicJson), places: places.map((place) => noteFolderJson(place, forms.get(place.home)!, foldersOf.get(place.dir))), problems });
			return 0;
		}
		for (const place of places) {
			const here = notes.filter((note) => note.place === place);
			if (here.length) io.out([`${place.label}:`, ...here.map((note) => noteLine(note))].join('\n'));
		}
		if (!notes.length) io.out(state ? `no Note is ${state} here` : values.all ? 'no Notes here' : 'no open Notes here (--all shows the closed ones)');
		for (const problem of problems) io.err(`${NAME}: ${problem}`);
		return 0;
	},
};

const showCommand: Command = {
	name: 'show',
	audience: 'person',
	summary: 'One Note whole',
	usage: '<id> [--layer …] [--json]',
	async run(args, io) {
		const { values, positionals } = parseCommandArgs(args, { ...layerOption, ...jsonOption }, true);
		const note = noteNamed(io, seenFrom(io), oneId(positionals), choiceOf('layer', values.layer, LAYER_CHOICES));
		if (values.json) printJson(io, { note: noteJson(note) });
		else io.out(noteText(note));
		return 0;
	},
};

const applyCommand: Command = {
	name: 'apply',
	audience: 'program',
	summary: 'Several changes as one, for booster',
	usage: '[--operator] [--json]   (a JSON document of changes on stdin)',
	async run(args, io) {
		const { values } = parseCommandArgs(args, { ...operatorOption, ...jsonOption });
		const changes = parseChanges(jsonIn(await io.stdin()), JSON_SCHEMA);
		const seen = seenFrom(io);
		// Only what runs outside every repository, as booster does, writes to both homes: it alone knows whose words it has.
		const outcome = applyChanges({ ...runOf(io, seen, values.operator), everyHome: seen.everyHome, first: undefined }, changes);
		if ('conflicts' in outcome) return printConflicts(io, outcome.conflicts, values.json);
		const { notes, topics } = outcome;
		const tell = tellIn(io, outcome);
		if (values.json) printJson(io, { notes: notes.map(noteJson), topics: topics.map(topicJson), ...tell });
		else io.out([...notes.map((note) => noteLine(note, true)), ...topics.map(({ value, place }) => `- topic ${value.id} (${place.label}): ${value.name}`), ...tellLines(tell)].join('\n') || 'done');
		return 0;
	},
};

/** `kalfa planner note …`. */
export const noteCommand = commandGroup({ name: 'note', commands: [listCommand, showCommand, addCommand, changeCommand, applyCommand, migrateCommand] });
