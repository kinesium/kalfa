// A marked Note on two machines (ADR 0006): both change its text between two
// syncs, and each change writes its time into the mark. The sync joins that by
// itself, and stops as before where a person has to decide.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { NoteJson } from '../../src/cli/json.ts';
import { registryPath } from '../../src/core/agents.ts';
import { homeFormat, MODES_FORMAT } from '../../src/core/memory/home-format.ts';
import { tempDir } from '../../test/helpers.ts';
import { document, runNote } from '../../test/note-fixtures.ts';
import { inProject, KEY, type Machine, twoMachines } from './sync-fixtures.ts';

const outside = tempDir();
const ID = 'aa01';

async function get({ env }: Machine): Promise<NoteJson> {
	const { out, err } = await runNote(outside, env, ['show', ID, '--json']);
	assert.equal(err, '');
	return JSON.parse(out).note;
}

async function set(machine: Machine, fields: object): Promise<NoteJson> {
	const { version } = await get(machine);
	const { code, out, err } = await runNote(outside, machine.env, ['apply', '--operator', '--json'], document([{ change: ID, base: version, set: fields }]));
	assert.equal(code, 0, err);
	return JSON.parse(out).notes[0];
}

/** Two machines in step, with a Note that `one` marked. */
async function marked() {
	const { one, two } = await twoMachines();
	one.write({ [registryPath('').replace(/^\//, '')]: `schema: 1\nagents:\n  app:\n    store: ${KEY}\n    autonomous: true\n` });
	const added = await runNote(outside, one.env, ['apply', '--operator'], document([{ add: { id: ID, key: KEY, title: 'Dark', body: 'Between the two, since git joins no lines that touch.', goal: 'A goal', doneWhen: 'A line', kind: 'small', mode: 'autonomous' } }]));
	assert.equal(added.code, 0, added.err);
	await one.synced();
	await two.synced();
	assert.deepEqual([homeFormat(one.home), homeFormat(two.home)], [MODES_FORMAT, MODES_FORMAT]);
	assert.deepEqual(await get(two), await get(one));
	return { one, two };
}

test('changes of other parts of a marked Note on two machines join with the later time of the two', async () => {
	const { one, two } = await marked();
	const { mode } = await get(one);
	await set(one, { title: 'Darker' });
	const last = await set(two, { goal: 'Another goal' });
	await one.synced();
	await two.synced();
	await one.synced();
	const note = await get(one);
	assert.deepEqual([note.title, note.goal, note.mode], ['Darker', 'Another goal', { ...mode, changed: last.mode!.changed }]);
	assert.deepEqual(await get(two), note);
});

test('a mark that one machine takes away is gone, also when the other one changed the text', async () => {
	const { one, two } = await marked();
	await set(one, { goal: 'Another goal' });
	await set(two, { mode: null });
	await one.synced();
	await two.synced();
	await one.synced();
	const note = await get(one);
	assert.deepEqual([note.goal, note.mode], ['Another goal', undefined]);
	assert.deepEqual(await get(two), note);
});

test('one part that both changed waits for a person, as on any other Note', async () => {
	const { one, two } = await marked();
	await set(one, { goal: 'Of one' });
	await set(two, { goal: 'Of two' });
	await one.synced();
	const { outcome, stop } = await two.sync();
	assert.deepEqual([outcome, stop!.files.map(({ path }) => path)], ['stopped', [inProject(`notes/${ID}.json`)]]);
	assert.equal((await get(two)).goal, 'Of two', 'the live file is as it was');
});
