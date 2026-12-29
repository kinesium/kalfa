// The join of a marked Note that both machines changed (ADR 0006), on the three
// texts that the sync gives it: what it joins, and what it leaves for a person.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Note } from '../../src/core/planner/note.ts';
import { tempDir } from '../../test/helpers.ts';
import { gitIn } from './git-run.ts';
import { joinNote } from './join-mark.ts';

const at = (minute: number): string => `2026-12-01T10:${String(minute).padStart(2, '0')}:00.000Z`;
const PATH = 'projects/github.com/o/app/notes/aa01.json';
const mode = (changed: number, given = 0, machine = 'one'): Note['mode'] => ({ is: 'autonomous', at: at(given), machine, changed: at(changed) });

const base = { schema: 2, id: 'aa01', state: 'inbox', mode: mode(0), title: 'A title', words: [{ text: 'An idea', written: at(0) }], body: 'A body', goal: 'A goal', doneWhen: 'A line', made: { at: at(0), machine: 'one' } };
const text = (note: object): string => `${JSON.stringify(note, undefined, 2)}\n`;
const git = gitIn(tempDir());
const join = (ours: object, theirs: object, from: object = base, path = PATH): Note | undefined => {
	const found = joinNote(git, path, [text(from), text(ours), text(theirs)]);
	if (found !== undefined) assert.equal(found, text(JSON.parse(found)), 'as kalfa writes it');
	return found === undefined ? undefined : JSON.parse(found);
};
const without = ({ mode: _, ...note }: typeof base) => note;

test('two machines that changed other parts of the text: both changes, with the later time, in either order', () => {
	const one = { ...base, mode: mode(5), title: 'Of one' };
	const two = { ...base, mode: mode(9), goal: 'Of two' };
	const both = { ...base, mode: mode(9), title: 'Of one', goal: 'Of two' };
	assert.deepEqual(join(one, two), both);
	assert.deepEqual(join(two, one), both);
});

test('a mark that one machine took away or gave anew is as it left it, beside a change of the text on the other', () => {
	const changed = { ...base, mode: mode(9), goal: 'Of two' };
	assert.deepEqual(join(without(base), changed), { ...without(base), goal: 'Of two' });
	assert.deepEqual(join(changed, without(base)), { ...without(base), goal: 'Of two' });
	const anew = { ...base, mode: mode(7, 7, 'two') };
	assert.deepEqual(join(anew, changed), { ...base, mode: mode(7, 7, 'two'), goal: 'Of two' });
});

test('a person decides where both gave a mark, both wrote one part, or the two make no Note', () => {
	assert.equal(join({ ...base, mode: mode(5, 5, 'one') }, { ...base, mode: mode(6, 6, 'two') }, without(base)), undefined);
	assert.equal(join({ ...base, mode: mode(5), title: 'Of one' }, { ...base, mode: mode(6), title: 'Of two' }), undefined);
	assert.equal(join({ ...without(base), title: 'x' }, { ...without(base), title: 'y' }, without(base)), undefined, 'no mark at all');
	assert.equal(joinNote(git, PATH, [text(base), '{', text(base)]), undefined);
	assert.equal(join({ ...base, mode: mode(5) }, { ...base, mode: mode(6) }, base, 'projects/github.com/o/app/other/aa01.json'), undefined);
	const deferred = { ...without(base), state: 'deferred', condition: 'later' };
	const marked = join(deferred, { ...base, mode: mode(6), goal: 'Of two' });
	assert.deepEqual(marked, { ...deferred, goal: 'Of two' }, 'a Note that waits has no mark');
});
