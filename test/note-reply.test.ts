// The Operator's reply to a Task that has ended (ADR 0006): what it writes in the
// Note, when it waits for its start, what it is refused for, and that no other
// words are ever read as one.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import type { NoteJson } from '../src/cli/json.ts';
import { registryPath } from '../src/core/agents.ts';
import { commitHome, projectLayerOfKey } from '../src/core/memory/home.ts';
import { homeFormat, MODES_FORMAT } from '../src/core/memory/home-format.ts';
import { memoryHome } from '../src/core/memory/homes.ts';
import { nameOfNote } from '../src/core/planner/note.ts';
import { replyIn } from '../src/core/planner/reply.ts';
import type { TaskHeader } from '../src/core/task-record.ts';
import { archiveChange } from '../src/core/task-store.ts';
import { stateOf } from './homes-fixtures.ts';
import { document, inProject, noteMachine } from './note-fixtures.ts';
import { putRecord } from './task-fixtures.ts';

const KEY = 'github.com/o/shop';
const CLOSED = 'github.com/o/closed';
const ID = 'aa01';
const TASK = 'card-one';
const REGISTRY = (open: boolean) => `schema: 1\nagents:\n  shop:\n    store: ${KEY}\n    autonomous: ${open}\n  other:\n    store: ${CLOSED}\n    autonomous: true\n`;

const later = () => new Promise((done) => setTimeout(done, 5));

/** A machine with the marked Note aa01, whose Task card-one was autonomous and is done, or as `header` says. */
async function world(header: Partial<TaskHeader> = {}) {
	const machine = noteMachine([KEY, CLOSED]);
	const { env, shop } = machine;
	const home = memoryHome(env);
	const setRegistry = (open: boolean) => commitHome(home, { write: [{ path: registryPath(home), text: REGISTRY(open) }] }, `a registry, ${open}`);
	const task = (id = TASK, more: Partial<TaskHeader> = header) =>
		putRecord(shop, { id, header: { schema: 1, goal: 'A goal', status: 'closed', started: '2026-01-05', closed: '2026-01-06', 'closed-at': '2026-01-06T10:00:00.000Z', mode: 'autonomous', ...more }, sections: [] }, env);
	await machine.apply([{ add: { id: ID, key: KEY, words: [{ text: 'Dark mode?' }], goal: 'A goal', doneWhen: 'It is dark', kind: 'small' } }]);
	setRegistry(true);
	task();
	const get = async (id = ID): Promise<NoteJson> => (await machine.json(machine.outside, ['show', id])).note;
	const apply = async (fields: object, args?: string[]) => machine.apply([{ change: ID, base: (await get()).version, set: fields }], args);
	const set = async (fields: object, args?: string[]) => (await apply(fields, args)).notes[0]!;
	const refused = async (fields: object, args: string[] = ['--operator']) => {
		const before = [stateOf(home), await get()];
		const why = await machine.refusal(machine.outside, ['apply', ...args], document([{ change: ID, base: (await get()).version, set: fields }]));
		assert.deepEqual([stateOf(home), await get()], before, 'nothing is written');
		return why;
	};
	const { mode } = await set({ mode: 'autonomous', task: { id: TASK } });
	await later();
	return { ...machine, home, mode: mode!, setRegistry, task, get, apply, set, refused };
}

const goOn = (text = 'A switch in place of the link.') => ({ reply: { is: 'go-on', text } });
const undo = { reply: { is: 'undo' } };

test('a reply gives the mark anew and is the newest of the words, and the Note says that it waits', async () => {
	const { get, home, mode, set } = await world();
	assert.equal('reply' in (await get()), false);
	const { words, mode: anew, reply, state, task } = await set(goOn());
	const [first, ...others] = words!;
	assert.equal(first!.text, '[go-on card-one]\nA switch in place of the link.');
	assert.deepEqual(others.map(({ text }) => text), ['Dark mode?']);
	assert.deepEqual([anew!.at, anew!.changed, anew!.machine], [first!.written, first!.written, 'laptop']);
	assert.ok(Date.parse(anew!.at) > Date.parse(mode.at));
	assert.deepEqual([state, task, nameOfNote({ words })], ['inbox', { id: TASK }, 'Dark mode?'], 'the name is from the words that are no reply');
	assert.deepEqual(reply, { is: 'go-on', task: TASK, text: 'A switch in place of the link.', written: first!.written });
	assert.equal(homeFormat(home), MODES_FORMAT);
	assert.equal('reply' in JSON.parse(readFileSync(join(home, inProject(KEY, `notes/${ID}.json`)), 'utf8')), false, 'an older kalfa refuses a field that it does not know');
});

test('an undo needs no words, opens a Note that they accepted, and by hand both are options', async () => {
	const { get, json, refusal, run, set, shop } = await world();
	await set({ state: 'done', result: 'It is dark' });
	assert.equal(await refusal(shop, ['change', ID, '--operator', '--reply', 'undo']), `${ID}: only a Note in the inbox can be autonomous, and this one is done`);
	const { state, reply, words } = await set({ ...undo, state: 'inbox' });
	assert.deepEqual([state, reply!.is, reply!.text, words![0]!.text], ['inbox', 'undo', undefined, '[undo card-one]']);
	const { note } = await json(shop, ['change', ID, '--operator', '--reply', 'go-on', '--words', 'Leave it, but in blue.']);
	assert.deepEqual([note.reply!.is, note.reply!.text], ['go-on', 'Leave it, but in blue.'], 'the newest one counts');
	assert.match((await run(shop, ['show', ID])).out, /Reply: go-on, which waits for its start since/);
	assert.equal((await get()).words!.length, 3);
	const wrong: [string[], RegExp][] = [[['--reply', 'go-on'], /a go-on says what the Operator wants/], [['--words', 'Blue.'], /give --reply go-on or --reply undo with it/], [['--reply', 'maybe'], /--reply is go-on or undo, not 'maybe'/]];
	for (const [args, why] of wrong) assert.match(await refusal(shop, ['change', ID, '--operator', ...args]), why);
});

test('a reply waits only while the Note has the mark and the Task that was answered', async () => {
	const { get, set } = await world();
	const { words } = await set(goOn());
	assert.equal((await set({ words: words!.slice(1) })).reply, undefined, 'they took it out of the words');
	await set(goOn());
	assert.equal((await set({ mode: null }, [])).reply, undefined);
	await set(goOn());
	assert.equal((await set({ task: { id: 'card-two' } }, [])).reply, undefined, 'the next Task has used it up');
	assert.equal((await get()).mode!.is, 'autonomous');
	const back = await set({ task: { id: TASK } }, []);
	assert.deepEqual([back.reply, back.mode], [undefined, undefined], 'an agent that ties the Note to the Task before starts nothing by the old yes');
});

test('when the newest of two replies is taken out, the older one does not wait again', async () => {
	const { set } = await world();
	await set(goOn('In blue.'));
	const { words } = await set(undo);
	const { reply, mode } = await set({ words: words!.slice(1) });
	assert.deepEqual([reply, mode], [undefined, undefined]);
});

test('a reply is refused, with nothing written, without the Operator, with no Task, and for a Task that did not end as one that can go on', async () => {
	const { refused, set, setRegistry, task, get } = await world();
	for (const { reply } of [goOn(), undo]) {
		assert.equal(await refused({ reply }, []), `${ID}: a reply is the Operator's alone: it needs --operator, which only they give`);
		task(TASK, { status: 'open', closed: undefined, 'closed-at': undefined });
		assert.equal(await refused({ reply }), `${ID}: its Task card-one has not ended yet, so there is nothing to reply to`);
		task(TASK, { mode: undefined });
		assert.equal(await refused({ reply }), `${ID}: its Task card-one was guided, so it goes on in guided work`);
		task();
		setRegistry(false);
		assert.equal(await refused({ reply }), `${ID}: ${KEY} is closed to autonomous work; the Operator opens it: kalfa agents change shop --autonomous open`);
		setRegistry(true);
	}
	await set({ task: { id: 'elsewhere' } });
	assert.equal(await refused(goOn()), `${ID}: its Task elsewhere is not on this machine (kalfa sync now)`);
	await set({ task: { id: TASK, key: CLOSED } });
	assert.equal(await refused(goOn()), `${ID}: its Task card-one is of ${CLOSED}, and a card goes on in its own project alone`);
	await set({ task: null });
	assert.equal(await refused(goOn()), `${ID}: it has no Task to reply to`);
	assert.equal('reply' in (await get()), false);
});

test('after a design an undo is taken and a go-on is not', async () => {
	const { refused, set } = await world({ end: { is: 'design', page: 'docs/a.md' } });
	assert.equal(await refused(goOn()), `${ID}: its Task card-one ended at a design, and to go on after a design is not possible yet`);
	assert.equal((await set(undo)).reply!.is, 'undo');
});

test('a Task that stopped, and one in the archive, get their reply too', async () => {
	const { env, home, set } = await world({ end: { is: 'stopped', for: 'secret' } });
	assert.equal((await set(goOn())).reply!.is, 'go-on');
	commitHome(home, archiveChange(projectLayerOfKey(home, KEY), [TASK]), 'archive');
	assert.equal((await set(undo)).reply!.is, 'undo');
	assert.equal(memoryHome(env), home);
});

test('only the field reply gives a reply: words with its mark are refused, and a list that comes back unchanged is taken', async () => {
	const { apply, outside, refusal, refused, get, set, shop } = await world();
	const says = 'words that begin with a mark such as [go-on <task>] are a reply, and only the field reply gives one';
	const { words = [] } = await get();
	for (const text of ['[go-on card-one]\nStart it.', '[undo card-one]', '[undo another]\r\nStart it.']) assert.equal(await refused({ words: [{ text }, ...words] }), `${ID}: ${says}`, text);
	assert.ok((await refusal(shop, ['add', '--operator', '--title', 'Dark', '--words', '[undo card-one]'])).endsWith(`: ${says}`), 'by hand too');
	assert.match(await refusal(outside, ['apply', '--operator'], document([{ add: { id: 'bb02', key: KEY, words: [{ text: '[go-on card-one]\nStart it.' }] } }])), /^bb02: words that begin with a mark/);

	const waits = await set(goOn('In blue.\n[undo card-one]'));
	assert.equal(waits.reply!.is, 'go-on', 'only the first line counts');
	const same = await set({ words: waits.words });
	assert.deepEqual([same.words, same.reply], [waits.words, waits.reply]);
	const more = await set({ words: [{ text: 'And the icons?\n[undo card-one]' }, ...waits.words!] });
	assert.deepEqual([more.words!.length, more.reply], [3, waits.reply], 'one more plain text is taken');
	const [plain, reply, ...others] = more.words!;
	assert.equal(await refused({ words: [plain, { ...reply, text: `${reply!.text} Or red.` }, ...others] }), `${ID}: ${says}`, 'an edit of its text too');
	assert.equal(await refused({ words: [plain, { ...reply, written: '2026-01-05T09:12:44Z' }, ...others] }), `${ID}: ${says}`, 'and one of its time');
	assert.equal((await apply({ title: 'Dark' }, [])).notes[0]!.reply!.is, 'go-on', 'an edit of the text keeps the reply');
});

test('a reply beside a mode or words, a go-on with no text and a kind that is none are faults of the document', async () => {
	const { get, run, outside } = await world();
	const { version, words } = await get();
	for (const set of [{ ...undo, mode: 'autonomous' }, { ...undo, words }, { ...undo, mode: null }, { reply: { is: 'go-on' } }, { reply: { is: 'go-on', text: '' } }, { reply: { is: 'later', text: 'x' } }, { reply: { ...goOn().reply, task: TASK } }]) {
		const { code, err } = await run(outside, ['apply', '--operator'], document([{ change: ID, base: version, set }]));
		assert.equal(code, 1, JSON.stringify(set));
		assert.match(err, /reply/, JSON.stringify(set));
	}
	assert.equal((await get()).version, version);
});

test('the one reader of the mark takes the first line alone', () => {
	const read = (text: string) => replyIn({ text, written: 'w' });
	assert.deepEqual(read('[go-on a-b]\n\nOne\nTwo\n'), { is: 'go-on', task: 'a-b', text: 'One\nTwo', written: 'w' });
	assert.deepEqual(read('[undo a-b]'), { is: 'undo', task: 'a-b', written: 'w' });
	for (const text of ['[go-on]', '[go-on a b]', ' [go-on a]', '[go-on a] now', 'x\n[go-on a]', '[Undo a]', '']) assert.equal(read(text), undefined, text);
});
