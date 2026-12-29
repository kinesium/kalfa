// A marked Note on two machines (ADR 0006). Each change of its text writes the
// time into the mark, so two changes between two syncs always meet there, and the
// sync stops for a person as at any other conflict (ADR 0004).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { NoteJson } from '../../src/cli/json.ts';
import { REGISTRY_FILE } from '../../src/core/memory/home-raise.ts';
import { homeFormat, MODES_FORMAT } from '../../src/core/memory/home-format.ts';
import { tempDir } from '../../test/helpers.ts';
import { document, putFiles, runNote } from '../../test/note-fixtures.ts';
import { git, inProject, KEY, type Machine, twoMachines } from './sync-fixtures.ts';
import { mergeDir } from './sync-folder.ts';

const outside = tempDir();
const ID = 'aa01';
const PATH = inProject(`notes/${ID}.json`);

async function get({ env }: Machine): Promise<NoteJson> {
	const { out, err } = await runNote(outside, env, ['show', ID, '--json']);
	assert.equal(err, '');
	return JSON.parse(out).note;
}

async function set(machine: Machine, fields: object): Promise<void> {
	const { version } = await get(machine);
	const { code, err } = await runNote(outside, machine.env, ['apply', '--operator'], document([{ change: ID, base: version, set: fields }]));
	assert.equal(code, 0, err);
}

/** Two machines in step, with a Note that `one` marked. */
async function marked() {
	const { one, two } = await twoMachines();
	one.write({ [REGISTRY_FILE]: `schema: 1\nagents:\n  app:\n    store: ${KEY}\n    autonomous: true\n` });
	const added = await runNote(outside, one.env, ['apply', '--operator'], document([{ add: { id: ID, key: KEY, title: 'Dark', body: 'Between the two, since git joins no lines that touch.', goal: 'A goal', mode: 'autonomous' } }]));
	assert.equal(added.code, 0, added.err);
	await one.synced();
	await two.synced();
	assert.deepEqual([homeFormat(one.home), homeFormat(two.home)], [MODES_FORMAT, MODES_FORMAT]);
	assert.deepEqual(await get(two), await get(one));
	return { one, two };
}

test('a change on one machine goes over with its time, and so does a mark that is taken away', async () => {
	const { one, two } = await marked();
	await set(one, { goal: 'Another goal' });
	await one.synced();
	await two.synced();
	assert.deepEqual(await get(two), await get(one));
	await set(two, { mode: null });
	await two.synced();
	await one.synced();
	assert.equal((await get(one)).mode, undefined);
});

test('changes of the text on both stop the sync at the mark, with the live file as it was, and the repair of a person finishes it', async () => {
	const { one, two } = await marked();
	await set(one, { title: 'Darker' });
	await set(two, { goal: 'Another goal' });
	await one.synced();
	const before = two.read(PATH);
	const { outcome, stop } = await two.sync();
	assert.deepEqual([outcome, stop!.files.map(({ path }) => path)], ['stopped', [PATH]]);
	assert.equal(two.read(PATH), before);

	const dir = mergeDir(two.home);
	putFiles(dir, { [PATH]: { ...JSON.parse(before), title: 'Darker' } });
	git(dir, 'add', PATH);
	await two.synced({ finish: true });
	await one.synced();
	const note = await get(one);
	assert.deepEqual([note.title, note.goal, note.mode?.is], ['Darker', 'Another goal', 'autonomous']);
	assert.deepEqual(await get(two), note);
});
