// A request session that the session host makes, but whose answer comes too late
// (ADR 0005): the next nudge of the thread takes that one, also when it shows only
// then, writes it in the thread and starts no second one. Nor does a nudge at the
// same time as another one.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setImmediate } from 'node:timers/promises';
import type { AgentHost } from '../../src/core/agent-host.ts';
import { HostRefused } from '../../src/core/errors.ts';
import { memoryHome } from '../../src/core/memory/homes.ts';
import { lateHost, letPass, marks, showsAfterLook, starts, TOO_LATE } from '../../test/late-fixtures.ts';
import { end, fakeHost, inSession, machine, named, promptsOf, request } from '../../test/request-fixtures.ts';
import { moveSide } from './elsewhere.ts';
import { aloneForAgent } from './request-start.ts';
import { readThread, writeReached } from './threads.ts';

const ID = 'a-database';

function twoAgents() {
	const setup = machine();
	const { base, app, infra } = setup;
	const fake = fakeHost([{ id: 'im', dir: infra, agent: 'infra', role: 'main' }], { 'github.com/o/infra': infra, 'github.com/o/app': app });
	const ask = (summary: string, by?: AgentHost) => request(app, base, ['new', '--to', 'infra', '--summary', summary], 'Please.', by);
	return { ...setup, ...fake, ask, thread: (id = ID) => readThread([memoryHome(base)], id) };
}

for (const [when, isLater] of [['before the next nudge', false], ['while the next nudge looks for it', true]] as const) {
	test(`a request session that shows ${when} is written in the thread, and none starts beside it`, async () => {
		const setup = twoAgents();
		const { base, app, host, calls, ask, thread } = setup;
		const late = lateHost(setup, () => assert.equal(marks(setup).length, 1, 'the mark is there before the host answers'));
		const asked = await ask('A database', late.host);
		assert.equal(asked.error, undefined);
		assert.match(asked.out, /^no nudge to Agent infra: .*context deadline exceeded/m);
		assert.deepEqual([thread().sessions, thread().nudged], [undefined, undefined]);
		const { id } = late.made[0]!;
		if (!isLater) late.show();
		const { out, code } = await request(app, base, ['nudge', ID], '', isLater ? showsAfterLook(host, late.show) : host);
		assert.equal(code, 0);
		assert.match(out, new RegExp(`^request session ${id} of Agent infra came late, from an earlier nudge: the thread names it now, and no second one was started$`, 'm'));
		assert.deepEqual(thread().sessions, { receiver: named(id) });
		assert.ok(thread().nudged);
		assert.deepEqual([starts({ calls }), promptsOf(calls).length, marks(setup)], [1, 1, []], 'its first prompt was the same one');
		assert.match((await request(app, base, ['nudge', ID], '', host)).out, new RegExp(`^nudged Agent infra in session ${id}, the one on the thread$`));
		assert.equal(starts({ calls }), 1);
	});
}

test('a late session of the asker gets the next question, which its first prompt did not have', async () => {
	const setup = twoAgents();
	const { base, app, infra, host, calls, sessions, ask, thread } = setup;
	await ask('A database', host);
	const receiver = inSession(base, sessions.at(-1)!.id);
	await request(infra, receiver, ['take', ID], '', host);
	const late = lateHost(setup);
	assert.match((await request(infra, receiver, ['ask', ID], 'Which region?', late.host)).out, /^no nudge to Agent work: .*deadline exceeded/m);
	const { id } = late.made[0]!;
	late.show();
	await request(app, inSession(base, id), ['reply', ID], 'Falkenstein.', host);
	calls.length = 0;
	assert.match((await request(infra, receiver, ['ask', ID], 'Which size?', host)).out, new RegExp(`^request session ${id} of Agent work came late`, 'm'));
	assert.deepEqual(calls.map(([what, to]) => [what, to]), [['prompt', id]]);
	assert.match(calls[0]![2]!, /asks a question about "A database"/);
	assert.deepEqual([thread().sessions?.asker, marks(setup)], [named(id), []]);
});

test('a host that started none starts one at the next nudge: at once where it said so, else when no session can come any more', async () => {
	const setup = twoAgents();
	const { base, app, host, ask, thread, sessions } = setup;
	const failing = (error: Error): AgentHost => ({ ...host, start: () => { throw error; } });
	await ask('A database', failing(TOO_LATE));
	letPass(setup);
	assert.match((await request(app, base, ['nudge', ID], '', failing(new HostRefused('booster is full')))).out, /booster is full/);
	assert.deepEqual(marks(setup), []);
	const asked = Date.now();
	assert.match((await request(app, base, ['nudge', ID], '', host)).out, /^started request session/);
	assert.ok(Date.now() - asked < 20_000, 'it does not wait for a session that cannot come');
	assert.deepEqual([starts(setup), marks(setup), thread().sessions], [1, [], { receiver: named(sessions.at(-1)!.id) }]);
});

test('the late sessions of two threads of one Agent: each thread gets its own', async () => {
	const setup = twoAgents();
	const { base, app, host, ask, thread } = setup;
	const late = lateHost(setup, () => letPass(setup));
	await ask('One', late.host);
	const first = late.made[0]!.id;
	late.show();
	await ask('Two', late.host);
	const second = late.made[0]!.id;
	late.show();
	assert.deepEqual(thread('one').sessions, { receiver: named(first) }, 'the start for the second thread writes the first one down');
	await request(app, base, ['nudge', 'two'], '', host);
	assert.deepEqual(thread('two').sessions, { receiver: named(second) });
	assert.deepEqual([starts(setup), marks(setup)], [2, []]);
});

test('a late session ends with its thread: once it took the thread and the asker is done, and when the thread is dropped before that', async () => {
	for (const verb of ['done', 'drop'] as const) {
		const setup = twoAgents();
		const { base, app, infra, host, calls, ask, thread } = setup;
		const late = lateHost(setup);
		await ask('A database', late.host);
		const { id } = late.made[0]!;
		late.show();
		if (verb === 'done') {
			const receiver = inSession(base, id);
			await request(infra, receiver, ['take', ID], '', host);
			await request(infra, receiver, ['answer', ID], 'It runs.', undefined);
		}
		calls.length = 0;
		const ended = await request(app, base, [verb, ID], verb === 'drop' ? 'Not needed.' : '', host);
		assert.match(ended.out, new RegExp(`^request session ${id} ends by itself`, 'm'), verb);
		assert.deepEqual(calls.map(([what, to]) => [what, to]), [...(verb === 'drop' ? [['prompt', id]] : []), ['retire', id]]);
		assert.deepEqual([thread().sessions, marks(setup)], [{ receiver: named(id) }, []]);
	}
});

test('a session that ended is no late one: the next nudge starts another', async () => {
	const setup = twoAgents();
	const { base, app, host, sessions, ask, thread } = setup;
	const late = lateHost(setup, () => letPass(setup));
	await ask('A database', late.host);
	letPass(setup);
	late.show();
	end(sessions, sessions.at(-1)!.id);
	assert.match((await request(app, base, ['nudge', ID], '', host)).out, /^started request session/);
	assert.deepEqual([starts(setup), thread().sessions], [2, { receiver: named(sessions.at(-1)!.id) }]);
});

const sideBySide = <T>(run: () => Promise<T>) => Promise.all([run(), run()]);

test('two nudges of one thread side by side start one session, which the thread names', async () => {
	const setup = twoAgents();
	const { base, app, host, calls, sessions, ask, thread } = setup;
	await ask('A database');
	const [first, second] = await sideBySide(() => request(app, base, ['nudge', ID], '', host));
	const { id } = sessions.at(-1)!;
	assert.match(first.out, new RegExp(`^started request session ${id} of Agent infra`));
	assert.match(second.out, new RegExp(`^session ${id} of Agent infra is on the thread now, by another nudge at the same time: no second one was started$`));
	assert.deepEqual([first.code, second.code, starts(setup), promptsOf(calls).length], [0, 0, 1, 1]);
	assert.deepEqual([thread().sessions, marks(setup)], [{ receiver: named(id) }, []]);
});

test('two that go on here side by side with what a session on another machine held start one session', async () => {
	const setup = twoAgents();
	const { base, infra, host, sessions, ask, thread } = setup;
	await ask('A database');
	await request(infra, inSession(base, 'im'), ['take', ID]);
	moveSide(thread(), 'receiver', named('there', 'two'));
	const both = await sideBySide(() => request(infra, base, ['nudge', ID, '--here'], '', host));
	const { id } = sessions.at(-1)!;
	assert.deepEqual([both.map(({ code }) => code), starts(setup), marks(setup)], [[0, 0], 1, []]);
	assert.deepEqual([thread().taker, thread().sessions], [named(id), { receiver: named(id) }]);
});

for (const [what, change, why] of [
	['is dropped', ({ app, base }) => request(app, base, ['drop', ID], 'Not needed.'), /the thread is dropped now/],
	['goes to a session on another machine', ({ thread }) => writeReached(thread(), { sessions: { receiver: named('there', 'two') } }, 'from the sync'), /booster session there on two holds its side of the thread/],
] as [string, (setup: ReturnType<typeof twoAgents>) => unknown, RegExp][]) {
	test(`a nudge starts nothing for a thread that ${what} while it waits for its turn`, async () => {
		const setup = twoAgents();
		const { base, app, host, ask } = setup;
		await ask('A database');
		const side = { agent: 'infra', home: memoryHome(base), thread: ID, side: 'receiver' } as const;
		const { nudge } = await aloneForAgent(side, base, async () => {
			const nudge = request(app, base, ['nudge', ID], '', host);
			await setImmediate();
			await change(setup);
			return { nudge };
		});
		assert.match((await nudge).out, why);
		assert.equal(starts(setup), 0);
	});
}
