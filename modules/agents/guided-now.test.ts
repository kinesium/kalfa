// A card that the user makes guided while its Task works (ADR 0005): the
// session and its workers hear it, new workers are guided, and the close is the
// one of guided work. The record of the Task keeps its header until then.
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import type { CoreEvent } from '../../src/core/events.ts';
import { projectLayerOfKey } from '../../src/core/memory/home.ts';
import { modeInWork } from '../../src/core/mode-in-work.ts';
import { compactFocus, renderRecord } from '../../src/core/task-record.ts';
import { document, runNote } from '../../test/note-fixtures.ts';
import { card, DONE, FIRST, KEY } from '../../test/card-fixtures.ts';
import { agentEnv, cli, handlerContext, orchestrator, promptsOf, worker } from '../../test/request-fixtures.ts';
import { putRecord } from '../../test/task-fixtures.ts';
import { compactBefore } from '../planner/compaction.ts';
import { sessionStartHandler } from './handlers.ts';

const GUIDED = /The user made this work guided, so its Task is not autonomous any more\. From now on ask them in this session/;
const GUIDED_DONE = '**Done:** It is dark.\n**Decisions:** none\n**Done when:** holds — the test ran\n';

/** The marked Note with its Task in work, and the change that makes the card guided, as booster sends it. */
async function inWork() {
	const setup = await card();
	const { base, get, host, infra, sessions } = setup;
	const change = async (set: object) => {
		const { code, out, err } = await runNote(infra, base, ['apply', '--operator', '--json'], document([{ change: 'aa01', base: (await get()).version, set }]));
		assert.equal(code, 0, err);
		return JSON.parse(out) as { tell?: { task: string; text: string }[] };
	};
	/** What the newest session, or the one with `id`, hears at its start. */
	const hears = async (cwd: string, role = 'worker', id = sessions.at(-1)!.id): Promise<string> => {
		const event: CoreEvent = { name: 'session.start', source: 'compact', session: 's', cwd } as never;
		return (await sessionStartHandler(() => host)(event, handlerContext(cwd, agentEnv(base, id, role))))?.context ?? '';
	};
	return { ...setup, change, hears };
}

test('the change says what to type into the session, and the session hears it at its next start and at a section close too', async () => {
	const { at, base, change, hears, host, record, sessions, start } = await inWork();
	assert.equal((await start(FIRST)).error, undefined);
	assert.match(await hears(at('feat-one')), /This Task is autonomous/);
	assert.equal('tell' in (await change({ title: 'Darker' })), false, 'an edit of the text tells nothing');
	const { tell } = await change({ mode: null });
	assert.deepEqual(tell!.map(({ task }) => task), ['feat-one']);
	assert.match(tell![0]!.text, /^kalfa worker: The user made this work guided/);
	assert.ok(!tell![0]!.text.includes('\n'));
	assert.equal(record('feat-one').header.mode, 'autonomous', 'the header stays, so an older kalfa reads what it wrote');
	const told = await hears(at('feat-one'));
	assert.match(told, GUIDED);
	assert.doesNotMatch(told, /This Task is autonomous/);
	const { err, code } = await cli(host, at('feat-one'), agentEnv(base, sessions.at(-1)!.id, 'worker'), ['section', 'close', 'One', '--task', 'feat-one'], '**Done:** x\n**Decisions:** none\n');
	assert.equal(code, 0);
	assert.match(err, GUIDED);
	const context = handlerContext(at('feat-one'), agentEnv(base, sessions.at(-1)!.id, 'worker'));
	const focus = compactBefore({ harness: 'fake', cwd: at('feat-one'), name: 'compact.before', trigger: 'auto' }, context)?.context;
	assert.match(focus ?? '', /^This session works on kalfa Task feat-one /);
	assert.notEqual(focus, compactFocus(record('feat-one')), 'nor does a compaction say that it is autonomous');
});

test('its close is the one of guided work, and the Task is then written with no mode, so it has no brief', async () => {
	const { change, close, record, show, start, work } = await inWork();
	assert.equal((await start(FIRST)).error, undefined);
	work('feat-one', true);
	await change({ mode: null });
	for (const [text, args, why] of [[DONE, [], /See|Undo/], [GUIDED_DONE, ['--end', 'design'], /this Task is guided/], ['**Done:** x\n', [], /ask the user whether it holds/]] as [string, string[], RegExp][]) {
		const { error } = await close('feat-one', text, ...args);
		assert.match(error ?? '', GUIDED);
		assert.match(error ?? '', why);
		assert.equal(record('feat-one').header.status, 'open');
	}
	assert.equal((await close('feat-one', GUIDED_DONE)).error, undefined);
	const closed = record('feat-one');
	assert.deepEqual([closed.header.status, closed.header.mode, closed.header.end], ['closed', undefined, undefined]);
	assert.doesNotMatch(renderRecord(closed), /mode:|agents\.at/);
	const { brief, mode } = await show('feat-one');
	assert.deepEqual([brief, mode], [undefined, undefined]);
});

test('for the workers of an autonomous orchestrator the Note of its Task decides', async () => {
	const { base, change, hears, host, infra, main, record, root, sessions, calls } = await inWork();
	assert.equal((await orchestrator(infra, main, ['--note', 'aa01', '--name', 'both-tools'], host)).error, undefined);
	const own = agentEnv(base, sessions.at(-1)!.id, 'orchestrator');
	const part = (name: string) => worker(root, own, ['--name', name, 'Do', 'a part', '--done-when', 'it is there'], host);
	assert.equal((await part('part-one')).error, undefined);
	assert.equal(modeInWork(record('part-one'), KEY, base), 'autonomous');
	assert.match(await hears(root), /This Task is autonomous/);

	const { tell } = await change({ mode: null });
	assert.deepEqual(tell!.map(({ task, text }) => [task, text.split(':')[0]]), [['both-tools', 'kalfa orchestrator'], ['part-one', 'kalfa worker']]);
	assert.match(tell![0]!.text, /Its workers in work are guided from now on too, and so is each new one/);
	assert.match(await hears(root), GUIDED);
	calls.length = 0;
	assert.equal((await part('part-two')).error, undefined);
	assert.equal(record('part-two').header.mode, undefined);
	assert.doesNotMatch(promptsOf(calls)[0]!, /This Task is autonomous/);
	assert.equal(modeInWork(record('part-one'), KEY, base), undefined);
});

test('a Task that no Note names any more is guided, one whose Note cannot be read is as its record says, and one that ended keeps its mode', async () => {
	const { base, change, home, record, root, start } = await inWork();
	assert.equal((await start(FIRST)).error, undefined);
	const now = () => modeInWork(record('feat-one'), KEY, base);
	const path = join(projectLayerOfKey(home, KEY).dir, 'notes', 'aa01.json');
	const text = readFileSync(path, 'utf8');
	writeFileSync(path, '{');
	assert.equal(now(), 'autonomous');
	writeFileSync(path, text);
	const { tell } = await change({ task: { id: 'feat-other' } });
	assert.deepEqual([now(), tell!.map(({ task }) => task)], [undefined, ['feat-one']]);
	const one = record('feat-one');
	putRecord(root, { ...one, header: { ...one.header, status: 'closed', closed: '2026-01-06' } }, base);
	assert.equal(now(), 'autonomous');
});

test('an agent that takes the Task off the Note has made the work guided too', async () => {
	const { base, record, set, start } = await inWork();
	assert.equal((await start(FIRST)).error, undefined);
	await set({ task: null });
	assert.equal(modeInWork(record('feat-one'), KEY, base), undefined);
});
