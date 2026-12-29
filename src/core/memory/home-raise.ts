// Which number a write gives a Memory home (ADR 0006). The number that this
// kalfa knows and the one of a home are two things. With 7 the cards of booster
// and the deferred items become Notes, and only their move (`kalfa planner note
// migrate`) does that to a home that has some. So the first write of a newer
// kalfa raises a home only where nothing is in the old form. It raises a home to
// 8 only with the first file that names a kind of work, and to 9 with the first
// Task that has a live part, since an older kalfa takes in nothing of a home with
// a number that it does not know. Another machine
// that shares the home holds nothing up: one with an older kalfa keeps its last
// state, works on there, and joins when it is upgraded.
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { KalfaError } from '../errors.ts';
import { filesBelow } from '../files-below.ts';
import { BEFORE_NOTES, FIRST_HOSTS, homeFormat, KINDS_FORMAT, LIVE_FORMAT, NOTES_FORMAT, parseKnown } from './home-format.ts';

/** The refs of the machines in a home, as they were at the last fetch; the sync brings them (modules/sync/machines.ts). */
export const KNOWN_MACHINES = 'refs/remotes/kalfa/machines/';
/** The file with the format in such a ref. */
export const FORMAT_FILE = 'format.yaml';

/** The first `schema` of the file of a Note and of a topic; a card and a topic of booster have an older one. */
export const NOTE_SCHEMA = 2;

/** Whether a file of a folder for notes is in the form from before the Note. What cannot be read counts as one, since nobody can say what would be lost. */
export function isOldNote(text: string): boolean {
	try {
		const { schema } = JSON.parse(text) as { schema?: unknown };
		return typeof schema !== 'number' || schema < NOTE_SCHEMA;
	} catch {
		return true;
	}
}

/** A folder of a home that can hold work in the old form: booster's notes, or deferred items, which have no other form. */
export interface WorkFolder {
	dir: string;
	holds: 'notes' | 'deferred';
}

/** A file that a write brings into the home, and its text. */
export interface Brought {
	/** Its path in the home. */
	path: string;
	read(): string;
}

/** A name with a dot is a note that its writer has not finished. */
const isHidden = (path: string): boolean => basename(path).startsWith('.');

const isOldIn = ({ holds }: WorkFolder, path: string, read: () => string): boolean => !isHidden(path) && (holds === 'notes' ? isOldNote(read()) : path.endsWith('.md'));

/** The files of a folder in the old form, by their paths. booster can take one away at any time, since it holds no lock: one that is gone is no work. */
function* oldIn(folder: WorkFolder): Generator<string> {
	for (const name of filesBelow(folder.dir)) {
		const path = join(folder.dir, name);
		try {
			if (isOldIn(folder, name, () => readFileSync(path, 'utf8'))) yield path;
		} catch (error) {
			if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
		}
	}
}

const holdsOld = (folder: WorkFolder): boolean => !oldIn(folder).next().done;

/** The files in the old form in a home where Notes are written: an older booster can add a card, and a sync can bring one. None where the old form is the one in use. */
export const strayOldFiles = (home: string, folders: readonly WorkFolder[]): string[] => ((homeFormat(home) ?? 0) < NOTES_FORMAT ? [] : folders.flatMap((folder) => [...oldIn(folder)]));

const folderOf = (path: string): string => basename(dirname(path));

/** What the folder of a file holds, when it is one for work that can be in the old form. */
const workIn = (path: string): WorkFolder['holds'] | undefined => (folderOf(path) === 'deferred' ? 'deferred' : dirname(path).split('/').includes('notes') ? 'notes' : undefined);

function bringsOld({ path, read }: Brought): boolean {
	const holds = workIn(path);
	return holds !== undefined && isOldIn({ dir: dirname(path), holds }, path, read);
}

/** Whether a Note names its kind of work, or that the Operator gave it. */
function hasNoteKind(text: string): boolean {
	if (isOldNote(text)) return false;
	const { kind, yours } = JSON.parse(text) as { kind?: unknown; yours?: unknown };
	return kind !== undefined || (Array.isArray(yours) && yours.includes('kind'));
}

/** Whether the header of a Task Record names its kind of work. */
const hasTaskKind = (text: string): boolean => /^kind:/m.test(/^---\r?\n([\s\S]*?)\n---/.exec(text)?.[1] ?? '');

function bringsKind({ path, read }: Brought): boolean {
	const folder = folderOf(path);
	if (folder === 'notes') return path.endsWith('.json') && hasNoteKind(read());
	return folder === 'tasks' && path.endsWith('.md') && hasTaskKind(read());
}

/** A heading of the live part of a Task, or a second branch in its header. */
const LIVE = /^(?:## (?:Steps|Decisions|Questions|Files|Notes)|branches:)\s*$/m;
/** The host of a session, wherever a file names one. */
const HOSTS = /^\s*(?:- )?host: "?([a-z0-9]+)"?\s*$/gm;

function bringsLive({ path, read }: Brought): boolean {
	if (!path.endsWith('.md')) return false;
	const text = read();
	return (folderOf(path) === 'tasks' && LIVE.test(text)) || (/^(?:tasks|requests)$/.test(folderOf(path)) && [...text.matchAll(HOSTS)].some(([, host]) => !FIRST_HOSTS.has(host!)));
}

/** The lowest number of a home with Notes in which these files can be read. */
export const neededBy = (files: readonly Brought[]): number => (files.some(bringsLive) ? LIVE_FORMAT : files.some(bringsKind) ? KINDS_FORMAT : NOTES_FORMAT);

const git = (home: string, ...args: string[]) => spawnSync('git', args, { cwd: home, encoding: 'utf8' });

/** The names of the machines that share this home, this one too, as they were at the last fetch; none in a home that is not there. */
export function knownMachineNames(home: string): string[] {
	if (!existsSync(home)) return [];
	const refs = git(home, 'for-each-ref', '--format=%(refname)', KNOWN_MACHINES);
	return refs.status === 0 ? refs.stdout.split('\n').filter(Boolean).map((ref) => ref.slice(KNOWN_MACHINES.length)) : [];
}

/** The machines that share this home and whose kalfa did not say that it reads a home with the number `needs`, this one too: for a notice, since none of them holds work up. One that says no number is from before the Notes. */
export function machinesBehind(home: string, needs = NOTES_FORMAT): string[] {
	const isBehind = (name: string): boolean => {
		const file = git(home, 'cat-file', 'blob', `${KNOWN_MACHINES}${name}:${FORMAT_FILE}`);
		try {
			return file.status !== 0 || (parseKnown(file.stdout, FORMAT_FILE) ?? BEFORE_NOTES) < needs;
		} catch {
			return true;
		}
	};
	return knownMachineNames(home).filter(isBehind);
}

/** Whether work in the old form keeps `home` at its number. `folders` are all of it that can hold work in the old form; `brings` are the files that a write puts into the home. */
export function isHeld(home: string, folders: readonly WorkFolder[], brings: readonly Brought[] = []): boolean {
	return (homeFormat(home) ?? 0) < NOTES_FORMAT && (folders.some(holdsOld) || brings.some(bringsOld));
}

/** The number that a write gives a home, when the home has a lower one. Refused for what a home cannot hold that its old cards keep at a lower number. */
export function raisedTo(home: string, folders: readonly WorkFolder[], brings: readonly Brought[]): number {
	const needed = neededBy(brings);
	if (!isHeld(home, folders, brings)) return needed;
	if (needed > NOTES_FORMAT) {
		const what = needed === LIVE_FORMAT ? 'steps, decisions or questions of a Task' : 'a kind of work';
		throw new KalfaError(`${home} cannot hold ${what} yet: its cards and deferred items are in the form from before the Notes; move them first (kalfa planner note migrate)`);
	}
	return BEFORE_NOTES;
}
