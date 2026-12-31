// The session host starts the work of a card itself (ADR 0005), from no session,
// against a fake host: what the Task, the first prompt and the document say,
// where the close reports, and a card that starts a second Task. What is refused:
// note-start-refused.test.ts; a start that was cut off: note-start-cut.test.ts.
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { test } from 'node:test';
import { isAgentPrompt } from '../../src/core/agent-host.ts';
import { taskShortId } from '../../src/core/short-id.ts';
import { earlierOf } from '../../src/core/task-after.ts';
import { waitingResults } from '../../src/core/waiting-results.ts';
import { DONE, KEY, ready } from '../../test/card-fixtures.ts';
import { agentEnv, cli, named, orchestrator, promptsOf } from '../../test/request-fixtures.ts';

const BRANCH = ['--branch', 'feat/own'];

test('a card in Ready becomes a guided Task of the Agent that owns its project, and its close reports to the main session without a prompt there', async () => {
	const { base, byHost, calls, get, host, record, sessions, told, worktree } = await ready();
	const before = await get();
	const { code, doc } = await byHost(BRANCH);
	assert.equal(code, 0);
	const { notes, ...document } = doc!;
	const session = named(sessions.at(-1)!.id);
	assert.deepEqual(document, { schema: 2, action: 'start', note: 'aa01', task: 'feat-own', shortId: taskShortId(KEY, 'feat-own'), project: KEY, agent: 'infra', role: 'worker', how: 'started', session, dir: worktree, branch: 'feat/own' });
	assert.ok(notes!.length && notes!.every((line) => !line.includes('\n')));
	const { header, live } = record('feat-own')!;
	assert.deepEqual([header.goal, header['done-when'], header.kind, header.mode, header.starter, live], ['Make it dark', 'It is dark', 'small', undefined, named('main'), undefined]);
	assert.deepEqual([(await get()).state, (await get()).ready, (await get()).task], ['ready', before.ready, { id: 'feat-own' }], 'the card stays where it is');
	assert.deepEqual(calls.map((call) => call.slice(0, 4)), [['start', worktree, 'infra', 'worker']], 'nothing else is asked of the host');

	const prompt = promptsOf(calls)[0]!;
	assert.ok(isAgentPrompt(prompt) && !prompt.includes('\n'));
	for (const says of [/^kalfa worker: Agent infra gives this session the work of a card that the user moved to Ready as Task feat-own,/, /that is their yes to this work\. It is no yes to a payment, a change of infrastructure, an install or a secret/, /The close reports to the main session of Agent infra where the user types next\.$/]) assert.match(prompt, says);
	assert.doesNotMatch(prompt, /autonomous|The card has no/);

	calls.length = 0;
	const own = agentEnv(base, session.id, 'worker');
	assert.equal((await cli(host, worktree, own, ['task', 'close'], `${DONE.split('**See:')[0]}`)).error, undefined);
	assert.deepEqual(promptsOf(calls), [], 'the main session gets no prompt');
	assert.deepEqual(told.map((each) => each[0]), ['infra']);
	assert.deepEqual(waitingResults(base).map(({ agent }) => agent), ['infra']);
});

test('with --starter the result is for that session, and the first prompt names it', async () => {
	const { byHost, calls, record, told, base, host, sessions, worktree } = await ready();
	assert.equal((await byHost([...BRANCH, '--starter', 'i2'])).code, 0);
	assert.deepEqual(record('feat-own')!.header.starter, named('i2'));
	assert.match(promptsOf(calls)[0]!, /The close reports to session i2\.$/);
	await cli(host, worktree, agentEnv(base, sessions.at(-1)!.id, 'worker'), ['task', 'close'], `${DONE.split('**See:')[0]}`);
	assert.deepEqual(told.map((each) => each.slice(0, 2)), [['infra', 'i2']]);
});

test('a name and an orchestrator start by the same call, and have no branch in the document', async () => {
	const one = await ready();
	const { doc } = await one.byHost(['--name', 'why-slow']);
	assert.deepEqual([doc!.task, doc!.dir, 'branch' in doc!], ['why-slow', one.root, false]);
	const two = await ready();
	const started = await two.byHost(['--name', 'both-tools'], { command: orchestrator });
	assert.deepEqual([started.doc!.role, started.doc!.task], ['orchestrator', 'both-tools']);
	assert.deepEqual(two.record('both-tools')!.header.parts, []);
	assert.match(promptsOf(two.calls)[0]!, /^kalfa orchestrator: Agent infra gives this session the work, with several parts, of a card that the user moved to Ready as Task both-tools\./);
});

test('a card with a title alone, or with their words alone, starts too: its owner writes what is missing, and the Task does not close before', async () => {
	const { base, byHost, calls, host, record, sessions, set, worktree } = await ready({});
	assert.equal((await byHost(BRANCH)).code, 0);
	const { header } = record('feat-own')!;
	assert.deepEqual([header.goal, header['done-when'], header.kind], ['Dark', undefined, undefined]);
	assert.match(promptsOf(calls)[0]!, /The card has no goal, no Done when, no kind of work\. Before any other work write what is missing.*kalfa planner task update --goal.*kalfa planner note change aa01/);
	const own = agentEnv(base, sessions.at(-1)!.id, 'worker');
	const close = () => cli(host, worktree, own, ['task', 'close'], DONE.split('**See:')[0]);
	assert.match((await close()).error ?? '', /came from a Note with no Done when/);
	assert.equal(record('feat-own')!.header.status, 'open');
	assert.equal((await cli(host, worktree, own, ['task', 'update', '--goal', 'Make all dark', '--done-when', 'All is dark', '--kind', 'small'])).error, undefined);
	assert.equal((await close()).error, undefined);
	assert.equal((await set({ goal: 'Make all dark', doneWhen: 'All is dark', kind: 'small' })).state, 'ready');

	const said = await ready({ title: null, words: [{ text: 'It is so bright\nat night, and this goes on for a whole line that is longer than a title would ever be.' }, { text: 'Older words' }] });
	assert.equal((await said.byHost(BRANCH)).code, 0);
	assert.equal(said.record('feat-own')!.header.goal, 'It is so bright at night, and this goes on for a whole line that is longer than a title would ever be.');
});

test('the text of the host stands whole behind the first prompt, and its beginning in the Task', async () => {
	const { byHost, calls, record } = await ready();
	const text = `First line\n\n## Section: no section\n**Done:** no part\n- a point\r\n\u001b[31mred\u0000\n${'x'.repeat(5000)}`;
	assert.equal((await byHost(BRANCH, { text })).code, 0);
	const [sentences, , said] = promptsOf(calls)[0]!.split(/\n\n(From the session host:)\n/);
	assert.ok(!sentences!.includes('\n') && sentences!.startsWith('kalfa worker: '));
	assert.equal(said, `First line\n\n## Section: no section\n**Done:** no part\n- a point\n[31mred\n${'x'.repeat(5000)}`, 'its lines stay, and what a terminal acts on goes');
	const { live, sections } = record('feat-own')!;
	const notes = live!.texts.Notes!;
	assert.deepEqual(sections, [], 'it is text alone in the record');
	assert.match(notes, /^The session host said at the start:\n\nFirst line\n\n## Section: no section\n\*\*Done:\*\* no part\n- a point\n/);
	assert.ok(notes.endsWith('x …') && notes.length < 4100, notes.slice(-20));
});

test('a marked card starts by the same call, as an autonomous Task', async () => {
	const { byHost, calls, get, record, set } = await ready();
	await set({ state: 'inbox', mode: 'autonomous' });
	assert.equal((await byHost(BRANCH)).doc!.how, 'started');
	assert.match(promptsOf(calls)[0]!, /of a card that the user marked as autonomous .*This Task is autonomous/);
	assert.doesNotMatch(promptsOf(calls)[0]!, /moved this card to Ready/);
	assert.deepEqual([(await get()).mode?.is, record('feat-own')!.header.mode], ['autonomous', 'autonomous']);
});

test('a session starts a card in Ready too, and is its starter; it gives no --starter', async () => {
	const { byHost, calls, main, record } = await ready();
	assert.deepEqual([(await byHost([...BRANCH, '--starter', 'i2'], { env: main })).code, calls], [2, []]);
	const { code, doc } = await byHost(BRANCH, { env: main });
	assert.deepEqual([code, doc!.how], [0, 'started']);
	assert.deepEqual(record('feat-own')!.header.starter, named('i1'));
	assert.match(promptsOf(calls)[0]!, /The user moved this card to Ready.*The close reports to that session\.$/);
});

test('a card that the user moves to Ready again after its Task ended starts a new Task, which names the one before', async () => {
	const { base, byHost, calls, get, host, record, sessions, set, worktree } = await ready();
	await byHost(BRANCH);
	await cli(host, worktree, agentEnv(base, sessions.at(-1)!.id, 'worker'), ['task', 'close'], DONE.split('**See:')[0]);
	calls.length = 0;
	const ended = await byHost(['--branch', 'feat/two']);
	assert.deepEqual([ended.code, ended.doc!.refused?.reason, ended.doc!.refused?.task], [1, 'ended', 'feat-own']);
	await set({ state: 'inbox' });
	await set({ state: 'ready' });
	assert.deepEqual((await byHost(BRANCH)).doc!.refused?.reason, 'name-taken', 'the name of the one that ended is its own');
	assert.equal((await byHost(['--branch', 'feat/two'])).doc!.how, 'started');
	assert.deepEqual((await get()).task, { id: 'feat-two' });
	const { header } = record('feat-own')!;
	assert.deepEqual(earlierOf(record('feat-two')!), { task: 'feat-own', closedAt: header['closed-at'], verdict: 'holds' });
	assert.match(promptsOf(calls)[0]!, /This card had a Task before, feat-own, .*read its close first \(kalfa planner task show/);
	assert.ok(existsSync(worktree), 'the worktree of the first one is not touched');
});
