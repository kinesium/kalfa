import assert from 'node:assert/strict';
import { chmodSync, existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { parse } from 'yaml';
import { registryPath } from '../../src/core/agents.ts';
import { twoHomes } from '../../src/core/memory/homes.ts';
import { editSettings } from '../../src/core/settings-edit.ts';
import { waitingResults } from '../../src/core/waiting-results.ts';
import { as, COMMON, filled, git, LOCAL, type Machine, machine, registry, SHARED, stateOf } from '../../test/homes-fixtures.ts';
import { machineNamed } from '../../test/helpers.ts';
import { takeAnswerBack, threadPath } from './threads.ts';

type World = Awaited<ReturnType<typeof filled>>;

const BOOSTER = `#!/bin/sh
log() { printf '%s\\036' "$*" >> "$KALFA_TEST_WORLD/booster.log"; }
case "$1" in
  project) cat "$KALFA_TEST_WORLD/projects.json" ;;
  list) log "$@"; cat "$KALFA_TEST_WORLD/sessions.json" ;;
  new) echo started ;;
  result) log "$@"; [ ! -e "$KALFA_TEST_WORLD/refuses" ] || { echo "no conversation has the id" >&2; exit 1; } ;;
  *) log "$@" ;;
esac
`;

const talk = (id: string, place: 'shared' | 'local' = 'shared'): NodeJS.ProcessEnv => ({ KALFA_AGENT_ROLE: 'conversation', BOOSTER_SESSION_ID: id, BOOSTER_SOCKET: '/run/booster.sock', ...(place === 'shared' && { KALFA_PLACE: 'shared' }) });
const RECEIVER = as(SHARED, 'request', 'started');
const THREAD = 'a-wider-table';

async function world(): Promise<World> {
	const made = await filled();
	const booster = join(made.root, 'bin', 'booster');
	writeFileSync(booster, BOOSTER);
	chmodSync(booster, 0o755);
	return made;
}

const callsOf = ({ root }: Machine): string[] => {
	const log = join(root, 'booster.log');
	const calls = existsSync(log) ? readFileSync(log, 'utf8').split('\x1e').filter(Boolean) : [];
	rmSync(log, { force: true });
	return calls;
};
const refuse = ({ root }: Machine): void => writeFileSync(join(root, 'refuses'), '');

const asks = (made: World, id = 'c1') => made.ok(made.outside, ['agents', 'request', 'new', '--to', SHARED, '--summary', 'A wider table'], { stdin: 'Please.', session: talk(id) });
const receives = (made: World, verb: string, stdin = '') => made.ok(made.shared, ['agents', 'request', verb, THREAD], { stdin, session: RECEIVER });
const replies = (made: World, verb: string, stdin = '', id = 'c1') => made.kalfa(made.outside, ['agents', 'request', verb, THREAD], { stdin, session: talk(id) });

interface HookOutput {
	stopReason?: string;
	systemMessage?: string;
	hookSpecificOutput?: { additionalContext?: string };
}

async function hook(made: World, name: string, payload: object, session = talk('c1'), cwd = made.outside): Promise<HookOutput & { context: string }> {
	const { out } = await made.ok(cwd, ['setup', 'hook', 'claude', name], { stdin: JSON.stringify({ session_id: 'harness', cwd, ...payload }), session });
	const output = (out ? JSON.parse(out) : {}) as HookOutput;
	return { ...output, context: output.hookSpecificOutput?.additionalContext ?? '' };
}
const say = (made: World, prompt: string, session?: NodeJS.ProcessEnv) => hook(made, 'prompt.submit', { hook_event_name: 'UserPromptSubmit', prompt }, session);
const start = (made: World, source: string, session?: NodeJS.ProcessEnv, cwd?: string) => hook(made, 'session.start', { hook_event_name: 'SessionStart', source }, session, cwd);

test('a conversation asks a Shared Agent; the question and the answer start no turn, its next prompt brings each once, and it replies and says done itself', async () => {
	const made = await world();
	const asked = await asks(made);
	assert.match(asked.out, /^Thread a-wider-table: this conversation asks Agent heron \(hop 1\)\.$/m);
	assert.match(asked.out, /each question, and the answer, waits here until the user's next prompt brings it/);
	const file = () => parse(readFileSync(threadPath(made.sharedHome, THREAD), 'utf8'));
	assert.deepEqual([file().from, file().messages[0].by, file().hops], [{ agent: 'conversation', session: { host: 'booster', id: 'c1', machine: 'box' } }, 'conversation', 1]);
	assert.ok(!existsSync(threadPath(made.localHome, THREAD)));

	await receives(made, 'take');
	callsOf(made);
	assert.match((await receives(made, 'ask', 'How wide?')).out, /^the conversation that asked, booster session c1 on box: its next prompt brings it$/m);
	assert.deepEqual(callsOf(made), ['result -session c1 Request a-wider-table to Agent heron asks a question: A wider table'], 'booster is told with no Agent, and nothing is typed or listed');
	assert.match((await start(made, 'resume')).systemMessage ?? '', /1 result of work that ended waits/);
	const question = await say(made, 'Good morning to you');
	assert.match(question.context, /^What came back on the requests of this conversation while it waited[^]*check the proof of an answer once at most[^]*Start a next step only where it has the user's yes already; otherwise ask\.[^]*\n- Request a-wider-table to Agent heron asks a question: A wider table\n {2}Read it \(kalfa agents request show a-wider-table\), then answer it: kalfa agents request reply a-wider-table\. When the answer is the user's to give, ask them first\.$/);
	assert.deepEqual(waitingResults(made.env), []);
	assert.equal((await say(made, 'And then?')).context, '', 'it comes once');
	await made.ok(made.outside, ['agents', 'request', 'nudge']);
	assert.deepEqual(callsOf(made), [], 'a nudge does not tell it again');

	assert.equal((await replies(made, 'reply', 'Three columns.')).code, 0);
	callsOf(made);
	await receives(made, 'answer', 'Merged as abc123.');
	assert.deepEqual(callsOf(made), ['result -session c1 Request a-wider-table to Agent heron is answered: A wider table']);
	assert.match((await say(made, 'How far is it?')).context, /\n- Request a-wider-table to Agent heron is answered: A wider table\n {2}Read the answer and check its proof \(kalfa agents request show a-wider-table\), then kalfa agents request done a-wider-table, or reply with what is missing\. Tell the user the outcome in a few lines\.$/);
	await receives(made, 'note', 'The worker closed.');
	assert.equal((await say(made, 'And now what?')).context, '', 'a note tells nothing');

	assert.equal((await replies(made, 'done')).code, 0);
	assert.deepEqual(waitingResults(made.env), [], 'it is not told of its own done');
	assert.deepEqual([file().status, file().messages.at(-1).by], ['done', 'conversation']);
});

test('only the conversation that asked acts as the asker, and none acts as the user or as an Agent', async () => {
	const made = await world();
	await asks(made);
	await receives(made, 'take');
	await receives(made, 'answer', 'Done.');
	const before = stateOf(made.sharedHome);
	for (const verb of ['reply', 'done', 'drop']) {
		const other = await replies(made, verb, 'Mine.', 'c2');
		assert.equal(other.code, 1, verb);
		assert.match(other.err, /this session is a conversation, and it did not ask 'a-wider-table'; only the session that asked acts as the asker/);
	}
	const foreign = await made.kalfa(made.outside, ['agents', 'request', 'drop', `the-${SHARED}-${COMMON}-request`, 'Not', 'needed'], { session: talk('c1') });
	assert.match(foreign.err, /it did not ask/, "a drop outside every repository is not the user's here");
	assert.match((await replies(made, 'release')).err, /only the user may release/);
	assert.match((await replies(made, 'take')).err, /only the receiving Agent may take/);
	assert.equal((await made.kalfa(made.shared, ['agents', 'request', 'done', THREAD], { session: as(`${SHARED}-two`, 'main') })).code, 1);
	assert.equal(stateOf(made.sharedHome), before);
	assert.match((await made.kalfa(made.outside, ['agents', 'request', 'drop', THREAD, 'Not', 'needed'])).err, /nothing is written there from a Local project or from outside every repository/, 'with no role as before');
});

test('a conversation is of no Agent in any folder: it starts no worker, and its request is its own also in a repository', async () => {
	const made = await world();
	const session = talk('c1');
	for (const cwd of [made.outside, made.shared]) {
		assert.match((await made.kalfa(cwd, ['agents', 'worker', '--name', 'look', 'Look', '--done-when', 'seen'], { session })).err, /a conversation starts no workers and no orchestrators/);
		assert.match((await made.kalfa(cwd, ['agents', 'orchestrator', '--name', 'look', 'Look', '--done-when', 'seen'], { session })).err, /a conversation starts no workers and no orchestrators/);
	}
	const out = await made.ok(made.shared, ['agents', 'request', 'new', '--to', SHARED, '--summary', 'From inside', '--for', 'x'].slice(0, -2), { stdin: 'Please.', session });
	assert.match(out.out, /this conversation asks Agent heron/);
	assert.match((await made.kalfa(made.outside, ['agents', 'request', 'new', '--to', SHARED, '--summary', 'S', '--for', THREAD], { stdin: 'x', session })).err, /leave out --for/);
	const unnamed = await made.kalfa(made.outside, ['agents', 'request', 'new', '--to', SHARED, '--summary', 'S'], { stdin: 'x', session: { KALFA_AGENT_ROLE: 'conversation', KALFA_PLACE: 'shared' } });
	assert.match(unnamed.err, /a conversation is known by its session/);
	assert.match((await made.kalfa(made.shared, ['planner', 'section', 'close', 'S'], { stdin: '**Done:** x', session })).err, /a conversation has no Task of its own/);
});

test('the registry takes no Agent with the name of the asker of a conversation', async () => {
	const made = await world();
	assert.match((await made.kalfa(made.outside, ['agents', 'add', 'github.com/o/heron-new', '--name', 'conversation'])).all, /conversation is no Agent's name/);
	const path = registryPath(made.sharedHome);
	writeFileSync(path, `${readFileSync(path, 'utf8')}  conversation:\n    store: github.com/o/heron-new\n`);
	assert.match((await made.kalfa(made.shared, ['agents', 'request', 'new', '--to', SHARED, '--summary', 'S'], { stdin: 'x', session: talk('c1') })).err, /'conversation' is no Agent's name/);
});

test('a notice that booster refuses loses no result, and the line says so', async () => {
	const made = await world();
	await asks(made);
	await receives(made, 'take');
	refuse(made);
	const { out } = await receives(made, 'ask', 'How wide?');
	assert.match(out, /^the conversation that asked, booster session c1 on box: its next prompt brings it; the user gets no notice of it \(booster result: no conversation has the id\)$/m);
	assert.match((await say(made, 'Good morning to you')).context, /- Request a-wider-table to Agent heron asks a question: A wider table\n/);
	assert.deepEqual(waitingResults(made.env), []);
});

test('a prompt that an older kalfa queued for an answer brings it once, and a late one is stopped', async () => {
	const made = await world();
	await asks(made);
	await receives(made, 'take');
	await receives(made, 'answer', 'Merged.');
	const typed = `kalfa request result ${waitingResults(made.env)[0]!.id}: Request a-wider-table to Agent heron is answered: A wider table. Read the answer.`;
	assert.deepEqual(await say(made, typed), { context: '' }, 'the prompt says it all');
	assert.deepEqual(waitingResults(made.env), []);
	assert.match((await say(made, typed)).stopReason ?? '', /a prompt before this one brought the result already/);
});

test('a drop by the other side or by the user comes to the conversation, and its own drop does not', async () => {
	for (const [who, by] of [['receiver', 'Agent heron'], ['operator', 'the user'], ['conversation', undefined]] as const) {
		const made = await world();
		await asks(made);
		await receives(made, 'take');
		callsOf(made);
		if (who === 'operator') writeFileSync(registryPath(made.sharedHome), registry({ [SHARED]: SHARED }));
		const cwd = { receiver: made.shared, operator: made.shared2, conversation: made.outside }[who];
		const session = { receiver: RECEIVER, operator: {}, conversation: talk('c1') }[who];
		await made.ok(cwd, ['agents', 'request', 'drop', THREAD, 'Not', 'needed'], { session });
		const calls = callsOf(made);
		assert.deepEqual(calls.filter((call) => call.startsWith('prompt c1 ')), [], who);
		assert.deepEqual(calls.filter((call) => call.startsWith('result ')), by ? [`result -session c1 Request a-wider-table to Agent heron was dropped by ${by}: A wider table`] : [], who);
	}
});

test('an answer that the sync brought is told by kalfa agents request nudge, once, on the machine of the conversation alone', async () => {
	const made = await world();
	await asks(made);
	await receives(made, 'take');
	callsOf(made);
	const two = machineNamed('two');
	const there = { ...RECEIVER, XDG_CONFIG_HOME: two.XDG_CONFIG_HOME, XDG_CACHE_HOME: join(made.root, 'cache-two'), XDG_DATA_HOME: join(made.home, '.local', 'share') };
	writeFileSync(join(two.XDG_CONFIG_HOME!, 'kalfa', 'config.yaml'), `schema: 1\nmachine: two\nmodules: [agents]\nsync-list: [github.com/o/${SHARED}*]\n`);
	const answered = await made.ok(made.shared, ['agents', 'request', 'answer', THREAD], { stdin: 'Merged.', session: there });
	assert.match(answered.out, /^booster session c1 on box, the conversation that asked, is told there once the thread has come to that machine; nothing is sent from this one$/m);
	assert.deepEqual(callsOf(made).filter((call) => /^(prompt|result) /.test(call)), []);
	await made.ok(made.outside, ['agents', 'request', 'nudge'], { session: { ...there, KALFA_AGENT: '', KALFA_AGENT_ROLE: '' } });
	assert.deepEqual(callsOf(made).filter((call) => /^(prompt|result) /.test(call)), [], 'the other machine never tells it');

	const before = stateOf(made.sharedHome);
	assert.match((await made.ok(made.outside, ['agents', 'request', 'nudge'])).out, /^a-wider-table: the conversation that asked, booster session c1 on box: its next prompt brings it$/m);
	assert.match(callsOf(made).join('\n'), /^result -session c1 Request a-wider-table to Agent heron is answered: /m);
	await made.ok(made.outside, ['agents', 'request', 'nudge']);
	assert.match((await made.ok(made.outside, ['agents', 'request', 'nudge', THREAD])).out, /was told already/);
	assert.deepEqual(callsOf(made).filter((call) => /^(prompt|result) /.test(call)), []);
	assert.equal(stateOf(made.sharedHome), before, 'the mark is of this machine, so the thread keeps its format');
});

test('an answer that was taken back before the conversation heard of it is not told; the next one is', async () => {
	const made = await world();
	await asks(made);
	await receives(made, 'take');
	const two = machineNamed('two');
	const there = { ...RECEIVER, XDG_CONFIG_HOME: two.XDG_CONFIG_HOME, XDG_CACHE_HOME: join(made.root, 'cache-two'), XDG_DATA_HOME: join(made.home, '.local', 'share') };
	writeFileSync(join(two.XDG_CONFIG_HOME!, 'kalfa', 'config.yaml'), `schema: 1\nmachine: two\nmodules: [agents]\nsync-list: [github.com/o/${SHARED}*]\n`);
	await made.ok(made.shared, ['agents', 'request', 'answer', THREAD], { stdin: 'The pull request is open.', session: there });
	takeAnswerBack(made.sharedHome, THREAD, { by: SHARED, at: new Date().toISOString(), text: 'The work goes on.' });
	callsOf(made);
	await made.ok(made.outside, ['agents', 'request', 'nudge']);
	assert.deepEqual(callsOf(made).filter((call) => call.startsWith('result ')), []);
	await made.ok(made.shared, ['agents', 'request', 'answer', THREAD], { stdin: 'Merged as abc123.', session: there });
	callsOf(made);
	await made.ok(made.outside, ['agents', 'request', 'nudge']);
	assert.deepEqual(callsOf(made).filter((call) => call.startsWith('result ')), ['result -session c1 Request a-wider-table to Agent heron is answered: A wider table']);
});

test('KALFA_PLACE counts for a conversation outside every repository alone', async () => {
	const made = await world();
	const add = (id: string, session: NodeJS.ProcessEnv, cwd = made.outside) => made.kalfa(cwd, ['memory', 'add', '--type', 'fact', '--layer', 'personal', '--id', id, '--summary', `The ${id}`], { stdin: 'It holds.', session });
	const homeOf = async (id: string, session: NodeJS.ProcessEnv, cwd?: string) => {
		assert.equal((await add(id, session, cwd)).code, 0);
		return [made.sharedHome, made.localHome].find((home) => git(home, 'ls-files').includes(`${id}.md`));
	};
	assert.equal(await homeOf('one', talk('c1')), made.sharedHome);
	assert.equal(await homeOf('two', talk('c1', 'local')), made.localHome);
	assert.equal(await homeOf('three', { KALFA_PLACE: 'shared' }), made.localHome, 'no role, so as before');
	assert.equal(await homeOf('four', { ...as(SHARED, 'worker'), KALFA_PLACE: 'shared' }), made.localHome, 'another role');
	assert.equal(await homeOf('five', talk('c1'), made.local), made.localHome, 'in a repository the sync list decides');
	assert.ok(!(await made.ok(made.outside, ['memory', 'list'], { session: talk('c1') })).all.includes(LOCAL));
	assert.match((await made.kalfa(made.outside, ['agents', 'request', 'new', '--to', SHARED, '--summary', 'S'], { stdin: 'x', session: talk('c1', 'local') })).err, /this conversation counts as Local here, and Agent heron has a Shared project/);
	assert.match((await made.kalfa(made.outside, ['agents', 'request', 'new', '--to', LOCAL, '--summary', 'S'], { stdin: 'x', session: talk('c1') })).err, /no Agent quokka in the registry/);
});

test('a Shared conversation gets no place of the Local home for its Notes, and no conversation writes to both homes', async () => {
	const empty = machine();
	const { shared: sharedHome, local: localHome } = twoHomes(empty.env)!;
	const made = { ...empty, sharedHome, localHome };
	const fact = ['memory', 'add', '--type', 'fact', '--layer', 'personal', '--summary', 'A fact'];
	for (const cwd of [made.shared, made.outside]) await made.ok(cwd, [...fact, '--id', cwd === made.shared ? 'here' : 'there'], { stdin: 'It holds.' });
	const shared = talk('c1');
	for (const args of [['notes', made.outside], ['notes', made.local], ['planner', 'note', 'list', '--folder', made.outside]]) assert.equal((await made.kalfa(made.outside, args, { session: shared })).code, 1, args.join(' '));
	assert.ok(!(await made.ok(made.outside, ['notes', '--all', '--json'], { session: shared })).out.includes(`${made.localHome}/`));
	assert.equal((await made.kalfa(made.outside, ['planner', 'note', 'migrate', '--yes'], { session: shared })).code, 1);
	const { places } = JSON.parse((await made.ok(made.outside, ['planner', 'note', 'list', '--json'], { session: shared })).out);
	assert.deepEqual(places.map(({ layer }: { layer: string }) => layer), ['personal']);
	const { note } = JSON.parse((await made.ok(made.outside, ['planner', 'note', 'add', '--title', 'Later', '--json'], { session: shared })).out);
	assert.equal(note.layer, 'personal', 'with no layer it goes where the conversation reads it');
	assert.ok(git(made.sharedHome, 'ls-files').includes(note.id));
	const local = stateOf(made.localHome);
	const machineNote = await made.kalfa(made.outside, ['planner', 'note', 'add', '--layer', 'machine', '--title', 'T'], { session: shared });
	assert.match(machineNote.err, /the Local home is not written from a Shared project or a Shared conversation/);
	assert.equal(stateOf(made.localHome), local);
	const document = JSON.stringify({ schema: 2, changes: [{ add: { id: 'n-both', layer: 'project', key: `github.com/o/${SHARED}`, title: 'T' } }] });
	const both = await made.kalfa(made.outside, ['planner', 'note', 'apply'], { stdin: document, session: talk('c1', 'local') });
	assert.match(both.err, /the Shared home is not written from a Local project or from outside every repository/);
});

test('the start of a conversation says what it is and names its live requests after a wake and a compaction, with no Sections, Tasks or Auto mode', async () => {
	const made = await world();
	editSettings(made.env, (settings) => {
		settings.setIn(['modules'], ['memory', 'agents', 'meter']);
		settings.setIn(['settings', 'meter', 'auto'], true);
	});
	const empty = await start(made, 'startup');
	assert.match(empty.context, /This is a conversation: a talk with the user about one subject, of no Agent and no repository\./);
	assert.match(empty.context, /It counts as Shared: /);
	assert.doesNotMatch(empty.context, /live requests/);
	await asks(made);
	await asks(made, 'c2');
	await receives(made, 'take');
	await receives(made, 'answer', 'Merged.');
	for (const source of ['startup', 'resume', 'clear', 'compact']) {
		const { context } = await start(made, source);
		assert.match(context, /The live requests of this conversation \(kalfa agents request show <id> reads one\):\nfor this conversation to reply to or to check:\n- a-wider-table \(answered, conversation → heron\): A wider table$/m, source);
		assert.doesNotMatch(context, /a-wider-table-2|Auto mode|section close|Remember:|first interface|quokka/, source);
	}
	const inside = await start(made, 'startup', talk('c1'), made.shared);
	assert.doesNotMatch(inside.context, /Open Tasks|section close|Auto mode/);
	assert.match((await start(made, 'startup', talk('c3', 'local'))).context, /It counts as Local: /);
	assert.match((await start(made, 'startup', { BOOSTER_SESSION_ID: 'c4', BOOSTER_SOCKET: '/run/booster.sock' })).context, /Auto mode/, 'a session with no role is as before');
});

test('list, show and find name a conversation with no short id of its own', async () => {
	const made = await world();
	await asks(made);
	const list = await made.ok(made.outside, ['agents', 'request', 'list'], { session: talk('c1') });
	assert.match(list.out, /conversation → heron [a-z]\d[a-z]\d/);
	assert.match((await made.ok(made.outside, ['agents', 'request', 'show', THREAD])).out, /^from +a conversation, booster session c1 on box$/m);
	const { request } = JSON.parse((await made.ok(made.outside, ['agents', 'request', 'show', THREAD, '--json'])).out);
	assert.deepEqual(request.from, { agent: 'conversation', session: { host: 'booster', id: 'c1', machine: 'box' } });
	const found = await made.ok(made.outside, ['agents', 'find', request.shortIds.asker]);
	assert.match(found.out, /conversation, the side of the asker/);
	assert.match(found.out, /booster session c1 on box \(conversation\)/);
	const { found: [side] } = JSON.parse((await made.ok(made.outside, ['agents', 'find', request.shortIds.asker, '--json'])).out);
	assert.deepEqual([side.agent, side.project, side.request.from], [undefined, undefined, 'conversation']);
});
