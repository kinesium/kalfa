// How the card of a Task that has ended goes on (ADR 0005, 0006), against a fake
// host: a change, an answer and an undo from the close of the first Task to that
// of the second. What is refused: from-reply-refused.test.ts.
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { test } from 'node:test';
import type { AgentHost } from '../../src/core/agent-host.ts';
import { HostRefused } from '../../src/core/errors.ts';
import type { CoreEvent } from '../../src/core/events.ts';
import { writeLine } from '../../src/core/line-of-work.ts';
import { afterLines, afterOf, workAt } from '../../src/core/task-after.ts';
import { readRecord } from '../../src/core/task-store.ts';
import { AS_STOPPED, card, commitOf, DONE, FIRST, NEXT, STOPPED } from '../../test/card-fixtures.ts';
import { agentEnv, handlerContext, HERE, loseLines, named, orchestrator, promptsOf } from '../../test/request-fixtures.ts';
import { git } from '../../test/space-fixtures.ts';
import { putRecord } from '../../test/task-fixtures.ts';
import { sessionStartHandler } from './handlers.ts';

test('a change: the next Task begins at the default branch with what is merged, names the one before, and has the refusal for memory', async () => {
	const { at, calls, get, goOn, record, run, show, start, close, work } = await card();
	const merged = await run(FIRST, DONE);
	const { reply } = await goOn();
	assert.equal(reply!.task, 'feat-one');
	const { out, error } = await start(NEXT);
	assert.equal(error, undefined);
	assert.doesNotMatch(out, /closes once its turn has ended/, 'a done Task has no session to look at');
	assert.equal(commitOf(at('feat-two')), merged, 'on what is merged');
	const next = record('feat-two');
	const after = { task: 'feat-one', end: { is: 'done' }, closedAt: record('feat-one').header['closed-at'], reply: { is: 'go-on', text: 'A switch in place of the link.', written: reply!.written } };
	assert.deepEqual([afterOf(next), next.header.goal, next.header.kind, next.header.mode], [after, 'Make it dark', 'small', 'autonomous']);
	assert.match(next.sections[0]!.parts.get('Remember')!, /refused a part of Task feat-one .* "A switch in place of the link\."/);
	assert.equal(calls.length, 1);
	assert.ok(promptsOf(calls)[0]!.includes(afterLines(afterOf(next), true)[0]!));
	const note = await get();
	assert.deepEqual([note.task, note.reply, note.mode!.is], [{ id: 'feat-two' }, undefined, 'autonomous'], 'the reply is used up');

	const { after: named, before } = await show('feat-two');
	assert.deepEqual([named, before!.map(({ id, end, brief }) => [id, end, brief!.undo])], [{ task: 'feat-one', reply: 'go-on' }, [['feat-one', undefined, 'Revert it.']]]);
	assert.equal('before' in (await show('feat-one')), false);
	work('feat-two', true);
	assert.equal((await close('feat-two', DONE)).error, undefined);
	assert.deepEqual([(await get()).task, (await get()).state], [{ id: 'feat-two' }, 'inbox'], 'the card waits for their next word');
});

test('an answer: the next Task begins at the commit of the one that stopped, and its session is ended while its worktree stays', async () => {
	const { at, calls, get, goOn, record, refused, run, sessions, start, work, close } = await card();
	const commit = (await run(FIRST, STOPPED, ...AS_STOPPED))!;
	assert.deepEqual(workAt(record('feat-one')), { commit, machine: HERE });
	const old = sessions.at(-1)!.id;
	git(at('feat-one'), 'commit', '-q', '--allow-empty', '-m', 'after the close');
	await goOn('Take the free one.');
	assert.equal(await refused([...NEXT, '--base', 'origin/HEAD']), 'aa01: it goes on from the work of its Task feat-one, on branch feat/one, so leave --base out');
	const { out, error } = await start(NEXT);
	assert.equal(error, undefined);
	assert.equal(commitOf(at('feat-two')), commit, 'as it was at the close');
	assert.deepEqual(calls.map(([what, id]) => [what, what === 'close' ? id : undefined]), [['start', undefined], ['close', old]]);
	assert.match(out, new RegExp(`Session ${old} of Task feat-one closes once its turn has ended; its worktree stays`));
	assert.match(promptsOf(calls)[0]!, /stopped \(secret\) on .* The user answers: "Take the free one\."\. .* Its work is on this branch already, from feat\/one\./);
	assert.equal(record('feat-two').sections[0]!.parts.has('Remember'), false);
	assert.equal(existsSync(at('feat-one')), true);
	work('feat-two', true);
	assert.equal((await close('feat-two', DONE)).error, undefined);
	assert.deepEqual((await get()).task, { id: 'feat-two' });
});

test('the session of the Task before is ended also when its line of work is gone or names another Task, and no other session is', async () => {
	const NAMED = ['--name', 'one'];
	const cases: [string, string[], string, (setup: Awaited<ReturnType<typeof card>>, old: string) => void][] = [
		['a name', NAMED, 'one', () => {}],
		['a branch', FIRST, 'feat-one', () => {}],
		['a branch whose worktree is gone', FIRST, 'feat-one', ({ root, at }) => void git(root, 'worktree', 'remove', '--force', at('feat-one'))],
		['a branch, with the line of another closed Task', FIRST, 'feat-one', ({ base, at }, old) => writeLine(base, named(old), { task: 'else', repo: at('feat-one') })],
	];
	for (const [what, args, task, change] of cases) {
		const setup = await card();
		const { base, calls, goOn, root, run, sessions, start } = setup;
		putRecord(root, { id: 'else', header: { schema: 1, goal: 'Else', branch: 'feat/else', status: 'closed', started: '2026-12-31', closed: '2026-12-31' }, sections: [] }, base);
		await run(args, STOPPED, ...AS_STOPPED);
		const old = sessions.at(-1)!.id;
		sessions.unshift({ id: 'beside', dir: root, agent: 'infra', role: 'worker' });
		loseLines(setup, [old]);
		change(setup, old);
		writeLine(base, named('beside'), { task: 'feat-one', repo: root });
		await goOn('Take the free one.');
		const { out, error } = await start(NEXT);
		assert.equal(error, undefined, what);
		assert.deepEqual(calls.filter(([call]) => call === 'close'), [['close', old]], what);
		assert.match(out, new RegExp(`Session ${old} of Task ${task} closes once its turn has ended`), what);
	}
});

test('the session of the Task before stays when its worktree has an open Task by now', async () => {
	const setup = await card();
	const { at, base, calls, goOn, root, run, sessions, start } = setup;
	await run(FIRST, STOPPED, ...AS_STOPPED);
	loseLines(setup, [sessions.at(-1)!.id]);
	git(at('feat-one'), 'checkout', '-q', '-b', 'feat/else');
	putRecord(root, { id: 'feat-else', header: { schema: 1, goal: 'Else', branch: 'feat/else', status: 'open', started: '2026-12-31' }, sections: [] }, base);
	await goOn('Take the free one.');
	const { out, error } = await start(NEXT);
	assert.equal(error, undefined);
	assert.deepEqual(calls.map(([call]) => call), ['start']);
	assert.doesNotMatch(out, /closes once its turn has ended/);
});

test('an undo: kalfa gives the goal, the Task takes back the work of the whole card, and its close frees the Note', async () => {
	const { calls, close, get, goOn, record, run, show, start, undo, work, set } = await card();
	await run(FIRST, DONE);
	await goOn();
	await run(NEXT, DONE);
	await set({ state: 'done', result: 'It is dark' });
	await set({ state: 'inbox', goal: null, doneWhen: null, kind: null });
	await undo('It broke the search.');
	assert.equal((await start(['--branch', 'feat/back'])).error, undefined);
	const { header, sections } = record('feat-back');
	assert.match(header.goal, /^Undo the work of this card: .* its Tasks feat-two, feat-one merged/);
	assert.match(header['done-when']!, /^Nothing that its Tasks feat-two, feat-one merged is on the default branch any more/);
	assert.deepEqual([header.kind, header.mode, afterOf({ sections })!.undoes], ['small', 'autonomous', ['feat-two', 'feat-one']]);
	assert.match(promptsOf(calls)[0]!, /undone: Tasks feat-two, feat-one\. .* They say: "It broke the search\."\./);
	assert.deepEqual((await show('feat-back')).before!.map(({ id }) => id), ['feat-two', 'feat-one']);
	work('feat-back', true);
	const { error, out } = await close('feat-back', DONE);
	assert.equal(error, undefined);
	assert.match(out, /Note aa01 has no Task any more: it is in the inbox, guided/);
	const { state, task, mode, reply, words } = await get();
	assert.deepEqual([state, task, mode, reply], ['inbox', undefined, undefined, undefined]);
	assert.deepEqual(words!.map(({ text }) => text.split('\n')[0]), ['[undo feat-two]', '[go-on feat-one]'], 'their words stay');
});

test('an undo that stopped leaves the card, and an answer goes on with the undo', async () => {
	const { close, get, goOn, record, run, start, undo, work, at } = await card();
	await run(FIRST, DONE);
	await undo();
	const commit = await run(['--branch', 'feat/back'], STOPPED, ...AS_STOPPED);
	assert.deepEqual([(await get()).task, (await get()).mode!.is], [{ id: 'feat-back' }, 'autonomous']);
	await goOn('Take the free one.');
	assert.equal((await start(['--branch', 'feat/back-two'])).error, undefined);
	const next = record('feat-back-two');
	assert.deepEqual([afterOf(next)!.undoes, afterOf(next)!.reply.is, commitOf(at('feat-back-two'))], [['feat-one'], 'go-on', commit]);
	assert.match(next.header.goal, /^Undo the work of this card: .* its Task feat-one merged/);
	work('feat-back-two', true);
	assert.equal((await close('feat-back-two', DONE)).error, undefined);
	assert.deepEqual([(await get()).task, (await get()).mode], [undefined, undefined]);
});

test('an undo that is done leaves a Note that they closed meanwhile, and its close runs again when it was cut short', async () => {
	const one = await card();
	await one.run(FIRST, DONE);
	await one.undo();
	assert.equal((await one.start(NEXT)).error, undefined);
	const closed = await one.set({ state: 'dropped', result: 'No more' });
	assert.equal((await one.close('feat-two', DONE)).error, undefined);
	assert.deepEqual(await one.get(), closed);

	const two = await card();
	await two.run(FIRST, DONE);
	await two.undo();
	assert.equal((await two.start(NEXT)).error, undefined);
	await two.set({ task: null, mode: null }, 'aa01');
	assert.equal(two.record('feat-two').header.status, 'open');
	assert.equal((await two.close('feat-two', DONE)).error, undefined, 'still the close of an autonomous Task, with See and Undo');
	assert.equal(two.record('feat-two').header.mode, 'autonomous');
});

test('a start that the session host refused goes on with the same prompt, and a session hears it again at each start', async () => {
	const { base, calls, goOn, host, root, record, run, sessions, start, at } = await card();
	await run(FIRST, DONE);
	await goOn();
	const down: AgentHost = { ...host, start: () => { throw new HostRefused('booster is full'); } };
	assert.match((await start(NEXT, down)).error ?? '', /booster is full/);
	const { error, out } = await start(NEXT);
	assert.equal(error, undefined);
	assert.match(out, /Task feat-two exists for this work: using it/);
	const [line] = afterLines(afterOf(record('feat-two')), true);
	assert.ok(promptsOf(calls)[0]!.includes(line!));
	const event: CoreEvent = { name: 'session.start', source: 'compact', session: 's', cwd: at('feat-two') } as never;
	const told = await sessionStartHandler(() => host)(event, handlerContext(at('feat-two'), agentEnv(base, sessions.at(-1)!.id, 'worker')));
	assert.ok(told!.context!.includes(line!));
	assert.equal(readRecord(root, 'feat-two', base)!.sections.length, 1);
});

test('an orchestrator goes on from a reply too', async () => {
	const { calls, goOn, host, infra, main, record, run } = await card();
	await run(FIRST, DONE);
	await goOn();
	assert.equal((await orchestrator(infra, main, ['--note', 'aa01', '--name', 'both-tools'], host)).error, undefined);
	assert.equal(afterOf(record('both-tools'))!.task, 'feat-one');
	assert.match(promptsOf(calls)[0]!, /This card goes on from Task feat-one/);
});
