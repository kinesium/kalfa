// The mark autonomous of a Note (ADR 0006): who gives it, where it holds, what
// takes it away, and the time of the last change of the text.
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import type { NoteJson } from '../src/cli/json.ts';
import { registryPath } from '../src/core/agents.ts';
import { commitHome } from '../src/core/memory/home.ts';
import { homeFormat, KINDS_FORMAT, MODES_FORMAT } from '../src/core/memory/home-format.ts';
import { memoryHome } from '../src/core/memory/homes.ts';
import { settingsPath } from '../src/core/settings.ts';
import { stateOf } from './homes-fixtures.ts';
import { document, inProject, noteMachine } from './note-fixtures.ts';

const KEY = 'github.com/o/shop';
const CLOSED = 'github.com/o/closed';
const FREE = 'github.com/o/free';
const ID = 'aa01';

const REGISTRY = `schema: 1\nagents:\n  shop:\n    store: ${KEY}\n    autonomous: true\n  other:\n    store: ${CLOSED}\n`;

/** A machine with an open project, a closed one and one that no Agent owns, and a whole Note in the inbox of the first. */
async function world() {
	const machine = noteMachine([KEY, CLOSED, FREE]);
	const home = memoryHome(machine.env);
	await machine.apply([{ add: { id: ID, key: KEY, words: [{ text: 'Dark mode?' }], title: 'Dark', goal: 'A goal', doneWhen: 'It is dark', kind: 'small' } }]);
	assert.equal(homeFormat(home), KINDS_FORMAT);
	commitHome(home, { write: [{ path: registryPath(home), text: REGISTRY }] }, 'a registry');
	const get = async (id = ID): Promise<NoteJson> => (await machine.json(machine.outside, ['show', id])).note;
	const set = async (fields: object, id = ID) => (await machine.apply([{ change: id, base: (await get(id)).version, set: fields }])).notes[0]!;
	const refused = async (fields: object, args: string[] = ['--operator'], id = ID) => machine.refusal(machine.outside, ['apply', ...args], document([{ change: id, base: (await get(id)).version, set: fields }]));
	const change = async (...args: string[]) => (await machine.json(machine.shop, ['change', ID, ...args])).note;
	/** The next writes come from the machine `name`. */
	const as = (name: string) => writeFileSync(settingsPath(machine.env), readFileSync(settingsPath(machine.env), 'utf8').replace(/^machine: .*$/m, `machine: ${name}`));
	return { ...machine, home, get, set, refused, change, as };
}

const later = () => new Promise((done) => setTimeout(done, 5));

/** By the times and not by their texts: these have no zeros at the end, so `.35Z` stands behind `.354Z`. */
const isLater = (a: string, b: string): boolean => Date.parse(a) > Date.parse(b);

test('the mark needs the rights of the Operator, by the options and by apply, and taking it away needs none', async () => {
	const { refusal, refused, change, shop, home, get } = await world();
	const says = `${ID}: the mode autonomous is the Operator's alone: it needs --operator, which only they give`;
	const before = stateOf(home);
	assert.equal(await refusal(shop, ['change', ID, '--mode', 'autonomous']), says);
	assert.equal(await refused({ mode: 'autonomous' }, []), says);
	assert.equal(stateOf(home), before);
	const marked = await change('--mode', 'autonomous', '--operator');
	const { mode } = marked;
	assert.deepEqual(mode, { is: 'autonomous', at: mode!.at, machine: 'laptop', changed: mode!.at });
	assert.match(mode!.at, /^\d{4}-\d\d-\d\dT[\d:.]+Z$/);
	assert.deepEqual([marked.state, marked.ready, marked.yours], ['inbox', undefined, ['title', 'goal', 'doneWhen', 'kind']], 'it is no yes of ready, and nothing that they wrote');
	assert.equal(homeFormat(home), MODES_FORMAT);
	assert.deepEqual(Object.keys(JSON.parse(readFileSync(join(home, inProject(KEY, `notes/${ID}.json`)), 'utf8'))).slice(0, 4), ['schema', 'id', 'state', 'mode']);
	assert.equal((await change('--mode', 'guided')).mode, undefined);
	assert.equal('mode' in (await get()), false);
});

test('an add gives the mark too, and a repeated one changes nothing on the machine that it names', async () => {
	const { apply, change, get, home, refusal, outside } = await world();
	const add = { id: 'bb02', key: KEY, words: [{ text: 'Another' }], mode: 'autonomous' };
	assert.match(await refusal(outside, ['apply'], document([{ add: { ...add, id: 'cc03', words: undefined, title: 'T' } }])), /^cc03: the mode autonomous is the Operator's alone/);
	assert.equal((await apply([{ add }])).notes[0]!.mode!.is, 'autonomous');
	await change('--mode', 'autonomous', '--operator');
	const before = [await get(), stateOf(home)];
	await later();
	await change('--mode', 'autonomous');
	assert.deepEqual([await get(), stateOf(home)], before);
});

test('on another machine the mark needs the Operator again and is given anew', async () => {
	const { change, get, as, refusal, shop } = await world();
	const first = (await change('--mode', 'autonomous', '--operator')).mode!;
	as('desk');
	await later();
	assert.match(await refusal(shop, ['change', ID, '--mode', 'autonomous']), /is the Operator's alone/);
	assert.deepEqual((await get()).mode, first);
	const second = (await change('--mode', 'autonomous', '--operator')).mode!;
	assert.deepEqual([second.machine, second.changed], ['desk', second.at]);
	assert.ok(isLater(second.at, first.at));
});

test('the mark holds in the inbox of a project that is open to it alone, and one refused change refuses the whole document', async () => {
	const { apply, get, home, refusal, refused, outside, run, set, shop } = await world();
	await apply([
		{ add: { id: 'c001', key: CLOSED, title: 'Closed' } },
		{ add: { id: 'f001', key: FREE, title: 'Free' } },
		{ add: { id: 'e001', layer: 'personal', title: 'Of none' } },
		{ add: { id: 'd001', key: KEY, title: 'Later', state: 'deferred' } },
		{ add: { id: 'r001', key: KEY, title: 'Now', state: 'ready' } },
	]);
	const mark = { mode: 'autonomous' };
	assert.equal(await refused(mark, undefined, 'c001'), `c001: ${CLOSED} is closed to autonomous work; the Operator opens it: kalfa agents change other --autonomous open`);
	assert.equal(await refused(mark, undefined, 'f001'), `f001: no Agent owns ${FREE}, so it is closed to autonomous work`);
	assert.equal(await refused(mark, undefined, 'e001'), 'e001: a Note of no project cannot be autonomous');
	for (const [id, state] of [['d001', 'deferred'], ['r001', 'ready']] as const) assert.equal(await refused(mark, undefined, id), `${id}: only a Note in the inbox can be autonomous, and this one is ${state}`);
	assert.deepEqual((await set({ ...mark, state: 'inbox' }, 'r001')).mode?.is, 'autonomous', 'a ready one goes back to the inbox in the same change');

	const before = stateOf(home);
	const both = [ID, 'c001'].map(async (id) => ({ change: id, base: (await get(id)).version, set: mark }));
	assert.match(await refusal(outside, ['apply', '--operator'], document(await Promise.all(both))), /^c001: /);
	assert.equal(stateOf(home), before);
	assert.match((await run(shop, ['change', ID, '--mode', 'sometimes'])).err, /--mode is guided or autonomous, not 'sometimes'/);
});

test('ready, deferred and another project take the mark away, a close keeps it, and an opened Note does not have it again', async () => {
	const { set, get } = await world();
	const mark = () => set({ mode: 'autonomous' });
	for (const state of ['ready', 'deferred']) {
		await mark();
		assert.equal((await set({ state })).mode, undefined, state);
		assert.equal((await set({ state: 'inbox' })).mode, undefined, 'it does not come back');
	}
	await mark();
	assert.equal((await set({ key: CLOSED })).mode, undefined, 'the yes was for the other project');
	const { mode } = await set({ key: KEY, mode: 'autonomous' });
	assert.equal(mode!.is, 'autonomous', 'a move that names the mark gives it');
	assert.deepEqual((await set({ state: 'done', result: 'It is dark' })).mode, mode);
	assert.equal((await set({ state: 'inbox' })).mode, undefined);
	assert.equal('mode' in (await get()), false);
});

test('a closed Note that is opened again loses the mark, and gets a new one only from the Operator', async () => {
	const { get, refused, set } = await world();
	const { mode } = await set({ mode: 'autonomous' });
	for (const state of ['done', 'dropped']) {
		const closed = await set({ state, result: 'So' });
		assert.equal(closed.mode!.is, 'autonomous', state);
		assert.equal(await refused({ state: 'inbox', mode: 'autonomous' }, []), `${ID}: the mode autonomous is the Operator's alone: it needs --operator, which only they give`);
		assert.deepEqual(await get(), closed);
		await later();
		const anew = (await set({ state: 'inbox', mode: 'autonomous' })).mode!;
		assert.deepEqual([isLater(anew.at, closed.mode!.at), anew.changed, anew.machine], [true, anew.at, mode!.machine], state);
		await set({ state, result: 'So' });
		assert.equal((await set({ state: 'inbox' })).mode, undefined, state);
		await set({ mode: 'autonomous' });
	}
});

test('a Task that is taken away takes the mark with it, since the start has used the yes; another Task in its place does not', async () => {
	const { change, get, refused, set } = await world();
	const { mode } = await set({ mode: 'autonomous' });
	assert.deepEqual((await change('--task', '')).mode, mode, 'there was no Task to take away');
	await change('--task', 'feat-dark');
	assert.deepEqual((await change('--task', 'feat-darker')).mode, mode);
	assert.equal(await refused({ task: null, mode: 'autonomous' }, []), `${ID}: the mode autonomous is the Operator's alone: it needs --operator, which only they give`);
	await later();
	const anew = await set({ task: null, mode: 'autonomous' });
	assert.deepEqual([anew.task, isLater(anew.mode!.at, mode!.at), anew.mode!.changed], [undefined, true, anew.mode!.at]);
	await change('--task', 'feat-dark');
	const without = await change('--task', '');
	assert.deepEqual([without.task, without.mode, 'mode' in (await get())], [undefined, undefined, false]);
	await set({ task: { id: 'feat-dark' }, mode: 'autonomous' });
	assert.equal((await set({ task: null })).mode, undefined);
});

test('changed is the time of the last change of the text, by anyone, and of no other change', async () => {
	const { json, set, shop } = await world();
	let { mode } = await set({ mode: 'autonomous' });
	const { at } = mode!;
	const still: object[] = [{ task: { id: 'feat-dark' } }, { booster: { schema: 1, rank: 2 } }, { yours: ['title'] }];
	for (const fields of still) {
		await later();
		assert.deepEqual((await set(fields)).mode, mode, JSON.stringify(fields));
	}
	const moves: object[] = [{ title: 'Darker' }, { words: [{ text: 'Really dark' }] }, { body: 'More' }, { goal: 'Another goal' }, { doneWhen: 'Another line' }, { kind: 'screen' }];
	for (const fields of moves) {
		await later();
		const next = (await set(fields)).mode!;
		assert.ok(isLater(next.changed, mode!.changed), JSON.stringify(fields));
		assert.deepEqual({ ...next, changed: '' }, { ...mode!, changed: '' });
		mode = next;
	}
	await later();
	const byAgent = (await json(shop, ['change', ID, '--body'], 'Of an agent')).note.mode!;
	assert.deepEqual([byAgent.at, isLater(byAgent.changed, mode!.changed)], [at, true]);
});

test('a guided Note and the list are as they were, but for the word of a marked one', async () => {
	const { run, shop, change, get } = await world();
	assert.equal('mode' in (await get()), false);
	const before = (await run(shop, ['list'])).out;
	assert.doesNotMatch(before, /autonomous|guided/);
	await change('--mode', 'autonomous', '--operator');
	assert.match((await run(shop, ['list'])).out, /autonomous/);
	assert.match((await run(shop, ['show', ID])).out, /autonomous since .* on laptop, its text as of /);
});
