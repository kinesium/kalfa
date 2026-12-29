// The one thing that the sync joins by a rule of its own (ADR 0006): the mark
// autonomous of a Note that both machines changed. Every change of the Note's
// text writes the time of it into the mark, so two changes that git joins on any
// other Note would always meet there. Of two such times the later one holds, and
// a mark that one side took away or gave anew is as that side left it. What else
// the two sides wrote is git's to join; where git cannot, or the two sides gave
// two marks, the Note waits for a person as any other file does.
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { KalfaError } from '../../src/core/errors.ts';
import { type Note, parseObject, readNote } from '../../src/core/planner/note.ts';
import type { Git } from './git-run.ts';

type Mark = Note['mode'];

const isSameMark = (a: Mark, b: Mark): boolean => a?.at === b?.at && a?.machine === b?.machine;

const later = (a: string, b: string): string => (Date.parse(a) < Date.parse(b) ? b : a);

/** The mark after both changes; `undefined` where each side gave one of its own. */
function joined(base: Mark, ours: Mark, theirs: Mark): { mark: Mark } | undefined {
	const mark = isSameMark(base, ours) ? theirs : isSameMark(base, theirs) || isSameMark(ours, theirs) ? ours : null;
	if (mark === null) return undefined;
	return { mark: mark && { ...mark, changed: [ours, theirs].reduce((at, side) => (isSameMark(side, mark) ? later(at, side!.changed) : at), mark.changed) } };
}

/** The text of a Note with this mark in place of its own, where kalfa writes it. */
const withMark = (note: Record<string, unknown>, mark: Mark): string =>
	`${JSON.stringify(Object.fromEntries(Object.entries(note).flatMap(([name, value]) => (name === 'mode' ? [] : name === 'state' && mark ? [[name, value], ['mode', mark]] : [[name, value]]))), undefined, 2)}\n`;

/** Has git join three texts, in a folder of its own. */
function joinTexts(git: Git, texts: readonly [string, string, string]): string | undefined {
	const dir = mkdtempSync(join(tmpdir(), 'kalfa-join-'));
	try {
		const [base, ours, theirs] = texts.map((text, n) => {
			const path = join(dir, `${n}`);
			writeFileSync(path, text, { mode: 0o600 });
			return path;
		});
		// It writes what it joined into the first file.
		return git.ok(['merge-file', '--quiet', ours!, base!, theirs!]) ? readFileSync(ours!, 'utf8') : undefined;
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
}

/** The Note at `path` from the three texts that git could not join; none where that needs a person. */
export function joinNote(git: Git, path: string, texts: readonly [base: string, ours: string, theirs: string]): string | undefined {
	if (basename(dirname(path)) !== 'notes' || !path.endsWith('.json')) return undefined;
	const id = basename(path, '.json');
	try {
		const raw = texts.map((text) => parseObject(text, path));
		const [base, ours, theirs] = raw.map((data) => readNote(data, path, id).mode);
		if (!ours && !theirs) return undefined;
		const mark = joined(base, ours, theirs);
		if (!mark) return undefined;
		const [one, two, three] = raw.map((data) => withMark(data, mark.mark));
		const text = joinTexts(git, [one!, two!, three!]);
		if (text !== undefined) readNote(parseObject(text, path), path, id);
		return text;
	} catch (error) {
		if (error instanceof KalfaError) return undefined;
		throw error;
	}
}
