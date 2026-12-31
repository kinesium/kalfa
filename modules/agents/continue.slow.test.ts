// `kalfa agents continue` on two machines (ADR 0004): a Task with commits and
// edits goes from one to the other and back, into a new session or the one that
// had it, and the list says beforehand what the step does. What it refuses is in
// continue-refused.slow.test.ts.
import assert from 'node:assert/strict';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { delimiter, join } from 'node:path';
import { test } from 'node:test';
import { HostRefused } from '../../src/core/errors.ts';
import { sessionHere } from '../../src/core/host-session.ts';
import { readLine } from '../../src/core/line-of-work.ts';
import { captureIo, tempDir } from '../../test/helpers.ts';
import { lateHost, showsAfterLook, starts, TOO_LATE } from '../../test/late-fixtures.ts';
import { named, promptsOf } from '../../test/request-fixtures.ts';
import { goingOnPath } from '../sync/api.ts';
import { commit, git, statusOf, write } from '../sync/bundle-fixtures.ts';
import { findCommand } from './command.ts';
import { APP, doing, opens, type Place, section, started, task, twoPlaces } from './continue-fixtures.ts';
import { openThread, readThread, writeThread } from './threads.ts';

// The session host of the machine that runs the tests is not asked.
const bin = tempDir();
writeFileSync(join(bin, 'booster'), "#!/bin/sh\necho '[]'\n", { mode: 0o755 });
process.env.PATH = `${bin}${delimiter}${process.env.PATH}`;

const read = (root: string, path: string) => readFileSync(join(root, path), 'utf8');

/** When the step on `machine` took the Task, as the history that came here says it. */
const movedAt = ({ home }: Place, id: string, machine: string): string => new Date(git(home, 'log', '-1', '--format=%cI', '-F', `--grep=task ${id}: goes on on ${machine}`)).toISOString();

test('the short id of a Task that another machine holds is the same here, and finds the session that this machine last said was in work on it', async () => {
	const { one, two } = await twoPlaces();
	await started(one);
	await two.lists();
	const { shortId } = await one.taskJson('feat-x');
	assert.equal((await two.taskJson('feat-x')).shortId, shortId);
	const io = captureIo(tempDir(), two.env);
	assert.equal(await findCommand(() => two.host).run([shortId], io), 0);
	const out = io.stdout.join('\n');
	assert.match(out, /^session +booster session one-worker on one, another machine; whether it lives is not known here$/m);
	assert.match(out, /^there +Machine one: last synced .*; booster session one-worker was open and idle then\.$/m);
});

test('a Task with a commit and edits goes to the other machine in one step, and comes back to the session that stayed open and idle', async () => {
	const { one, two } = await twoPlaces();
	const tree = await started(one);
	opens(two, 'two-main', two.app, { role: 'main' });
	const [item, ...more] = await two.lists();
	assert.deepEqual(more, []);
	const { updated, from, code, ...rest } = item!;
	assert.ok(Date.parse(updated));
	assert.deepEqual(rest, { id: 'feat-x', project: APP, agent: 'work', role: 'worker', goal: 'The goal of feat-x', doneWhen: 'it works', kind: 'small', branch: 'feat/x', next: 'the rest of X', folder: two.app });
	const { synced, said, ...machine } = from;
	assert.ok(Date.parse(synced!) && Date.parse(said!));
	assert.deepEqual(machine, { machine: 'one', inWork: true, session: { ...named('one-worker'), state: 'idle' } });
	const { made, ...comes } = code!;
	assert.ok(Date.parse(made!));
	assert.deepEqual(comes, { state: 'comes', commits: 1, edits: true, files: 2, untracked: 1, leftOut: 0 });

	const there = await two.continues(['feat-x', '--project', APP]);
	assert.equal(there.err, '');
	const dir = two.treeOf();
	const { notes, ...done } = there.json;
	assert.deepEqual(done, {
		schema: 2, action: 'continue', task: 'feat-x', project: APP, agent: 'work', role: 'worker', from: 'one', how: 'started', session: named('new0', 'two'), dir, branch: 'feat/x',
		code: { commits: 1, edits: true, files: 2, untracked: 1, leftOut: 0 },
	});
	assert.deepEqual(notes, ['one said last that a worker on Task feat-x (app) is open and idle there; what it does from now on does not come here by itself', 'mine.txt stayed on one, since git does not know it there']);
	assert.deepEqual([read(dir, 'made.txt'), read(dir, 'a.txt')], ['made there\n', 'one\ntwo, edited\nthree\n']);
	assert.deepEqual(statusOf(dir).map((line) => line.slice(3)), ['a.txt', 'staged.txt']);
	assert.deepEqual(two.calls.map((call) => call.slice(0, 4)), [['start', dir, 'work', 'worker']]);
	assert.equal(promptsOf(two.calls)[0], `kalfa worker: this session of Agent work goes on with Task feat-x, which one had until now, in this checkout on branch feat/x. The user asked for that. Read the Task: kalfa planner task show --brief --task feat-x. The kind of this work is small. Its code came into this checkout from one: 1 commit that origin does not have and edits. Go on from its Next. Do it under this repository's rules; record each logical Section with kalfa planner section close, and close the Task with kalfa planner task close when its Done when holds or cannot hold. The close reports to the main session of Agent work where the user types next.`);
	assert.deepEqual(there.sends, [dir]);
	assert.deepEqual(two.record('feat-x').header.starter, named('main', 'two'), 'no one of the main sessions, though one lives');
	assert.deepEqual({ ...readLine(two.env, sessionHere('booster', 'new0', two.env)), at: 0 }, { task: 'feat-x', repo: dir, at: 0 });

	// The same step again finds it here.
	const again = await two.continues(['feat-x']);
	assert.deepEqual(again.json, { schema: 2, action: 'continue', task: 'feat-x', project: APP, agent: 'work', role: 'worker', how: 'here', session: named('new0', 'two'), dir, branch: 'feat/x', notes: [] });
	assert.equal(two.calls.length, 1);
	assert.deepEqual((await two.continues()).json.tasks, []);

	// The session there learns that the Task moved with the next sync.
	assert.equal((await one.taskJson('feat-x')).moved, undefined);
	commit(dir, { 'more.txt': 'made on two\n' }, 'a commit on two');
	write(dir, { 'a.txt': 'one\ntwo, edited twice\nthree\n' });
	section(two, 'feat-x', dir, 'More', 'the end of X');
	await two.leaves(dir);
	const [back] = await one.lists();
	assert.deepEqual((await one.taskJson('feat-x')).moved, { to: 'two', since: movedAt(one, 'feat-x', 'two'), session: named('one-worker') });
	assert.equal((await two.taskJson('feat-x')).moved, undefined);
	assert.deepEqual([back!.from.machine, back!.session, back!.refused, back!.next], ['two', { ...named('one-worker'), state: 'idle' }, undefined, 'the end of X']);

	const home = await one.continues(['feat-x']);
	assert.equal(home.err, '');
	assert.deepEqual([home.json.how, home.json.session, home.json.dir, home.json.from], ['went-on', named('one-worker'), tree, 'two']);
	assert.match(home.json.code!.kept!, /^refs\/kalfa\//);
	assert.deepEqual([read(tree, 'more.txt'), read(tree, 'a.txt'), read(tree, 'mine.txt')], ['made on two\n', 'one\ntwo, edited twice\nthree\n', 'not known\n']);
	assert.deepEqual(one.calls.map((call) => call.slice(0, 2)), [['prompt', 'one-worker']]);
	assert.match(promptsOf(one.calls)[0]!, /^kalfa worker: Task feat-x is back in this session, in this checkout on branch feat\/x: two had it since you last worked on it, and the user has it go on here now\. What you know of it is old, and files that you read can be others now\. Read the Task: .* Its code came into this checkout from two: 2 commits that origin does not have and edits\. What this checkout had before is kept under refs\/kalfa\/\S+\. Go on from its Next\. .*The close reports to the main session of Agent work where the user types next\.$/);
	assert.deepEqual(one.record('feat-x').header.starter, named('main'));
	await one.leaves(tree);
	await two.lists();
	assert.deepEqual((await two.taskJson('feat-x')).moved, { to: 'one', since: movedAt(two, 'feat-x', 'one'), session: named('new0', 'two') });
	assert.equal((await one.taskJson('feat-x')).moved, undefined);
});

test('back on a machine whose session is at work, asks, or has text that is not sent, nothing changes until it is free; one that ended gets a new session beside it', async () => {
	const { one, two } = await twoPlaces();
	const tree = await started(one);
	doing(one, 'one-worker', 'asking');
	await two.lists();
	assert.equal((await two.continues(['feat-x'])).code, 0);
	const dir = two.treeOf();
	commit(dir, { 'more.txt': 'made on two\n' }, 'a commit on two');
	await two.leaves(dir);

	const before = JSON.stringify([git(tree, 'rev-parse', 'HEAD'), statusOf(tree)]);
	for (const [now, reason, words] of [['asking', 'asks', /^booster session one-worker \(worker\) here, which had Task feat-x before it went on on two, has a question to you open, from before the Task moved\. Answer or dismiss it there; then the same step goes on/], ['working', 'at-work', /is at work\. When its turn has ended, the same step goes on with the Task there$/], [undefined, 'no-host', /does not say whether it is at work/]] as const) {
		doing(one, 'one-worker', now);
		const { code, json } = await one.continues(['feat-x']);
		assert.equal(code, 1);
		assert.deepEqual([json.schema, json.action, json.refused!.reason], [2, 'continue', reason]);
		assert.match(json.refused!.message, words);
		const [listed] = (await one.continues()).json.tasks!;
		assert.deepEqual(listed!.refused, json.refused, 'the list says the same');
		assert.equal(listed!.session!.state, now);
	}
	assert.equal(JSON.stringify([git(tree, 'rev-parse', 'HEAD'), statusOf(tree)]), before);
	assert.deepEqual([one.calls, one.record('feat-x').header.starter], [[], named('main', 'two')]);

	// Between the look and the prompt the session can become busy: the code is here then, and the Task is not.
	doing(one, 'one-worker', 'idle');
	const late = await one.continues(['feat-x'], { host: { ...one.host, promptIfReady: () => { doing(one, 'one-worker', 'working'); return 'the agent works'; } } });
	assert.equal(late.json.refused!.reason, 'at-work');
	assert.match(late.json.refused!.message, /cannot take it back now: the agent works\. Task feat-x is still two's, its code is in .*feat-x, and the same step goes on from there$/);
	assert.equal(read(tree, 'more.txt'), 'made on two\n');
	assert.deepEqual(one.record('feat-x').header.starter, named('main', 'two'));
	assert.equal((await one.continues(['feat-x'])).json.refused!.reason, 'at-work', 'its own turn is no sign that it got the prompt');
	doing(one, 'one-worker', 'idle');
	const [listed] = (await one.continues()).json.tasks!;
	assert.deepEqual([listed!.code, listed!.refused], [{ state: 'none', same: true }, undefined]);
	const done = await one.continues(['feat-x']);
	assert.deepEqual([done.json.how, done.json.session!.id, done.json.code], ['went-on', 'one-worker', undefined]);
	assert.equal(one.calls.length, 1);

	// And there again: the session of before has ended, with its place kept or not.
	write(tree, { 'b.txt': 'edited on one\n' });
	await one.leaves(tree);
	await two.lists();
	two.sessions.find(({ id }) => id === 'new0')!.ended = true;
	const anew = await two.continues(['feat-x']);
	assert.equal(anew.err, '');
	assert.deepEqual([anew.json.how, anew.json.session!.id, anew.json.dir, read(dir, 'b.txt')], ['started', 'new1', dir, 'edited on one\n']);
});

test('the same step clicked twice at once starts one session, and one that ended half-way is finished by the next', async () => {
	const { one, two } = await twoPlaces();
	await started(one);
	await two.lists();
	const both = await Promise.all([two.continues(['feat-x']), two.continues(['feat-x'])]);
	assert.deepEqual(both.map(({ json }) => json.how).sort(), ['here', 'started']);
	assert.equal(two.calls.length, 1);

	const dir = two.treeOf();
	commit(dir, { 'more.txt': 'made on two\n' }, 'a commit on two');
	await two.leaves(dir);
	await one.lists();
	// Ended right after the host took the prompt, and right after it started a session.
	const ends = () => { throw new Error('killed'); };
	const { host } = one;
	await assert.rejects(one.continues(['feat-x'], { host: { ...host, promptIfReady: (id, text) => { host.promptIfReady(id, text); doing(one, id, 'working'); return ends(); } } }), /killed/);
	assert.deepEqual(one.record('feat-x').header.starter, named('main', 'two'));
	const finished = await one.continues(['feat-x']);
	assert.deepEqual([finished.json.how, finished.json.session!.id, one.calls.length], ['went-on', 'one-worker', 1]);
	assert.deepEqual(one.record('feat-x').header.starter, named('main'));

	await one.leaves(one.treeOf());
	two.sessions.splice(0);
	await two.lists();
	await assert.rejects(two.continues(['feat-x'], { host: { ...two.host, start: (...args) => { doing(two, two.host.start(...args), 'working'); return ends(); } } }), /killed/);
	assert.equal(two.calls.length, 2);
	const next = await two.continues(['feat-x']);
	assert.deepEqual([next.json.how, next.json.session!.id, two.calls.length], ['started', two.sessions[0]!.id, 2]);
	assert.equal((await two.continues(['feat-x'])).json.how, 'here');
});

for (const [when, isLater] of [['before the same step comes again', false], ['while the same step looks for it', true]] as const) {
	test(`a session that the host made too late, and that shows ${when}, goes on with the Task, and none starts beside it`, async () => {
		const { one, two } = await twoPlaces();
		await started(one);
		await two.lists();
		const { host, made, show } = lateHost(two);
		const first = await two.continues(['feat-x'], { host });
		assert.equal(first.json.refused!.reason, 'not-started');
		assert.match(first.json.refused!.message, /deadline exceeded.*Task feat-x is still one's/s);
		assert.deepEqual(two.record('feat-x').header.starter, named('one-main'));
		const { id } = made[0]!;
		if (!isLater) show();
		const { json, err } = await two.continues(['feat-x'], isLater ? { host: showsAfterLook(two.host, show) } : {});
		assert.equal(err, '');
		assert.deepEqual([json.how, json.session!.id, json.dir], ['started', id, two.treeOf()]);
		assert.equal(readLine(two.env, sessionHere('booster', id, two.env))?.task, 'feat-x');
		assert.deepEqual(two.record('feat-x').header.starter, named('main', 'two'));
		assert.equal((await two.continues(['feat-x'])).json.how, 'here');
		assert.equal(starts(two), 1);
	});
}

test('a host that started none starts one at the next step: at once where it said so, else when no session can come any more', async () => {
	const { one, two } = await twoPlaces();
	await started(one);
	await two.lists();
	const failing = (error: Error) => ({ host: { ...two.host, start: () => { throw error; } } });
	assert.equal((await two.continues(['feat-x'], failing(TOO_LATE))).json.refused!.reason, 'not-started');
	const note = goingOnPath(two.home);
	const asked = JSON.parse(readFileSync(note, 'utf8'));
	writeFileSync(note, JSON.stringify({ ...asked, at: new Date(Date.now() - 31_000).toISOString() }));
	assert.equal((await two.continues(['feat-x'], failing(new HostRefused('booster new: no room')))).json.refused!.reason, 'not-started');
	assert.equal(existsSync(note), false, 'its no leaves nothing to look for');
	const { json } = await two.continues(['feat-x']);
	assert.deepEqual([json.how, starts(two)], ['started', 1]);
});

test('two Tasks with a name whose sessions both come late: the step for the second waits for the first one, and each gets its own', async () => {
	const { one, two } = await twoPlaces();
	opens(one, 'one-main', one.app, { role: 'main' });
	for (const id of ['first', 'second']) task(one, id, { starter: named('one-main'), session: named(`one-${id}`) });
	await one.leaves();
	await two.lists();
	const { host, made, show } = lateHost(two);
	assert.equal((await two.continues(['first'], { host })).json.refused!.reason, 'not-started');
	const first = made[0]!.id;
	setTimeout(show, 700);
	assert.equal((await two.continues(['second'], { host })).json.refused!.reason, 'not-started');
	const second = made[0]!.id;
	assert.notEqual(second, first);
	show();
	const doneSecond = await two.continues(['second']);
	assert.deepEqual([doneSecond.json.how, doneSecond.json.session!.id], ['started', second]);
	doing(two, first, 'idle');
	const doneFirst = await two.continues(['first']);
	assert.deepEqual([doneFirst.json.how, doneFirst.json.session!.id], ['went-on', first]);
	assert.equal(starts(two), 2);
});

test("an orchestrator's Task goes on with its parts: each comes with the same command, and reports to the orchestrator here", async () => {
	const { one, two } = await twoPlaces();
	await started(one);
	const starter = named('one-main');
	task(one, 'part-y', { branch: 'feat/y', starter: named('o1') });
	task(one, 'whole', { starter, session: named('o1'), parts: [{ task: 'feat-x' }, { task: 'part-y' }] });
	task(one, 'look', { starter, session: named('w9') });
	opens(one, 'o1', one.app, { role: 'orchestrator', task: 'whole' });
	opens(one, 'w9', one.app, { task: 'look' });
	await one.leaves();
	const listed = new Map((await two.lists()).map((item) => [item.id, item]));
	assert.deepEqual([...listed].map(([id, { role, partOf, code }]) => [id, role, partOf, code?.state]).sort(), [['feat-x', 'worker', 'whole', 'comes'], ['look', 'worker', undefined, undefined], ['part-y', 'worker', 'whole', 'none'], ['whole', 'orchestrator', undefined, undefined]]);

	// A part that comes first is told of its orchestrator when that one comes.
	assert.equal((await two.continues(['part-y'])).err, '');
	assert.deepEqual(two.record('part-y').header.starter, named('main', 'two'));
	assert.doesNotMatch(promptsOf(two.calls).at(-1)!, /its owner/, 'no owner here yet, so it asks the user');
	assert.equal(git(two.treeOf('feat-y'), 'rev-parse', 'HEAD'), git(two.app, 'rev-parse', 'origin/main'));
	const whole = await two.continues(['whole']);
	assert.equal(whole.err, '');
	const { session, starter: teller } = two.record('whole').header;
	assert.deepEqual([whole.json.role, whole.json.dir, whole.json.branch, session, teller], ['orchestrator', two.app, undefined, whole.json.session, named('main', 'two')]);
	assert.match(promptsOf(two.calls).at(-1)!, /^kalfa orchestrator: this session of Agent work goes on with Task whole, which one had until now\. .* These parts are still on another machine: feat-x\. The user's step for this Task is the yes for them too: bring each one here with kalfa agents continue <part>, which starts its worker\. .*The close reports to the main session of Agent work where the user types next\.$/);
	assert.deepEqual(two.record('part-y').header.starter, whole.json.session);
	assert.equal((await two.continues(['feat-x'])).err, '');
	assert.deepEqual(two.record('feat-x').header.starter, whole.json.session);

	const look = await two.continues(['look']);
	assert.deepEqual([look.err, look.json.dir, look.json.code], ['', two.app, undefined]);
	assert.match(promptsOf(two.calls).at(-1)!, /^kalfa worker: .*This worker has no branch: /);
	assert.deepEqual(two.record('look').header.session, look.json.session);
	assert.deepEqual((await two.continues()).json.tasks, []);

	// Back to the sessions that had them.
	await two.leaves();
	assert.deepEqual((await one.lists()).find(({ id }) => id === 'whole')!.session, { ...named('o1'), state: 'idle' });
	assert.deepEqual((await one.taskJson('look')).moved, { to: 'two', since: movedAt(one, 'look', 'two'), session: named('w9') });
	for (const [id, own] of [['whole', 'o1'], ['look', 'w9']] as const) assert.deepEqual([(await one.continues([id])).json.how, one.record(id).header.session], ['went-on', named(own)]);

	// A closed one is still marked, without the time.
	task(one, 'look', { ...one.record('look').header, status: 'closed', closed: '2026-12-26' });
	await one.leaves();
	await two.lists();
	assert.deepEqual([(await two.taskJson('look')).moved, (await two.taskJson('whole')).moved!.since], [{ to: 'one', session: look.json.session }, movedAt(two, 'whole', 'one')]);
});

test("a worker's Task with parts goes on in a worker: where a name leaves its role open the other machine says it, and a part reports to the worker here", async () => {
	const { one, two } = await twoPlaces();
	const starter = named('one-main');
	await started(one, { parts: [{ task: 'part-y' }] });
	task(one, 'part-y', { branch: 'feat/y', starter: named('one-worker') });
	for (const [id, role, session] of [['look', 'worker', 'w8'], ['whole', 'orchestrator', 'o1']] as const) {
		task(one, id, { starter, session: named(session), parts: [{ task: `part-of-${id}` }] });
		opens(one, session, one.app, { role, task: id });
	}
	await one.leaves();
	const listed = await two.lists();
	assert.deepEqual(listed.map(({ id, role, partOf }) => [id, role, partOf]).sort(), [['feat-x', 'worker', undefined], ['look', 'worker', undefined], ['part-y', 'worker', 'feat-x'], ['whole', 'orchestrator', undefined]]);

	const lead = await two.continues(['feat-x']);
	assert.deepEqual([lead.err, lead.json.role, lead.json.branch], ['', 'worker', 'feat/x']);
	assert.match(promptsOf(two.calls).at(-1)!, /^kalfa worker: .* These parts are still on another machine: part-y\. /);
	assert.equal((await two.continues(['part-y'])).err, '');
	assert.deepEqual(two.record('part-y').header.starter, lead.json.session, 'its record names no session, but the line of work of the worker does');
	assert.match(promptsOf(two.calls).at(-1)!, /^kalfa worker: .* This work is a part, and the session that started it is its owner/);
	const look = await two.continues(['look']);
	assert.deepEqual([look.err, look.json.role, two.record('look').header.session], ['', 'worker', look.json.session]);
	assert.match(promptsOf(two.calls).at(-1)!, /^kalfa worker: /);
});

test("a request's Task moves its thread too, and one that was started by hand goes on in a worker", async () => {
	const { one, two } = await twoPlaces();
	await started(one, { starter: undefined, thread: 'a-database' });
	const at = new Date().toISOString();
	const thread = openThread({ id: 'a-database', home: one.home, summary: 'A database', from: { agent: 'infra', session: named('i1') }, to: 'work', text: 'Please.', at });
	writeThread({ ...thread, status: 'taken', taker: named('r1') }, 'a request of a test');
	task(one, 'by-hand', { branch: 'by-hand' });
	const hand = one.worktree('by-hand');
	opens(one, 'h1', hand, { task: 'by-hand' }).role = undefined;
	write(hand, { 'b.txt': 'edited by hand\n' });
	await one.leaves(hand);
	await one.leaves(one.treeOf());
	assert.deepEqual((await two.lists()).map(({ id, from }) => [id, from.machine]).sort(), [['by-hand', 'one'], ['feat-x', 'one']]);
	for (const id of ['feat-x', 'by-hand']) assert.equal((await two.continues([id])).err, '');
	assert.match(promptsOf(two.calls)[0]!, /The close reports to the thread's own session, which answers the thread\.$/);
	assert.deepEqual([readThread([two.home], 'a-database').taker, two.record('by-hand').header.starter], [named('main', 'two'), named('main', 'two')]);
	assert.equal(read(two.treeOf('by-hand'), 'b.txt'), 'edited by hand\n');
	assert.deepEqual((await two.continues()).json.tasks, []);
});

test('a branch that moved on on origin comes as the other machine has it, and the session is told to join the two', async () => {
	const { one, two } = await twoPlaces();
	const tree = await started(one);
	const third = join(tempDir(), 'third');
	git(two.app, 'worktree', 'add', '-q', '-b', 'elsewhere', third, 'origin/main');
	commit(third, { 'other.txt': 'by someone else\n' }, 'another commit');
	git(third, 'push', '-q', 'origin', 'elsewhere:feat/x');
	await two.lists();
	const done = await two.continues(['feat-x']);
	assert.equal(done.err, '');
	const dir = two.treeOf();
	assert.equal(git(dir, 'rev-parse', 'HEAD'), git(tree, 'rev-parse', 'HEAD'));
	assert.ok(done.json.notes!.includes('origin has 1 commit on feat/x that are not in this code; the session is told to join them'));
	assert.match(promptsOf(two.calls)[0]!, /origin has 1 commit on feat\/x that are not here: join them before you go on \(git merge origin\/feat\/x\)\./);

	// Without code of its own there, the work goes on from what origin has.
	git(one.app, 'push', '-q', 'origin', 'main:feat/z');
	task(one, 'feat-z', { branch: 'feat/z', starter: named('one-main') });
	const loose = one.worktree('loose');
	git(loose, 'checkout', '-q', '--detach');
	write(loose, { 'b.txt': 'whose is it\n' });
	await one.leaves(loose);
	await two.lists();
	const plain = await two.continues(['feat-z']);
	assert.equal(plain.err, '');
	assert.ok(plain.json.notes!.includes(`one has unfinished code of ${APP} on no branch, which did not go out and can be of this Task: it is on no branch`), plain.json.notes!.join('\n'));
	assert.equal(git(two.treeOf('feat-z'), 'rev-parse', '--abbrev-ref', '@{upstream}'), 'origin/feat/z');
});
