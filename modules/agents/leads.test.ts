// A worker that finds a second part of its work and leads its Task (ADR 0005),
// against a fake host: the parts it starts, what it hears after a /clear and a
// compaction, the results it gets, its close, and the sessions that start no
// parts, since they are one.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { test } from 'node:test';
import { isAgentPrompt } from '../../src/core/agent-host.ts';
import { dispatch } from '../../src/core/dispatcher.ts';
import type { CoreEvent } from '../../src/core/events.ts';
import { memoryHome } from '../../src/core/memory/homes.ts';
import { modeInWork } from '../../src/core/mode-in-work.ts';
import type { TaskHeader } from '../../src/core/task-record.ts';
import { readRecord } from '../../src/core/task-store.ts';
import { DONE, FIRST, KEY, marked, ready } from '../../test/card-fixtures.ts';
import { agentEnv, cli, end, handlerContext, modulesOf, named, orchestrator, ownArgs, ownMachine, promptsOf, request, worker } from '../../test/request-fixtures.ts';
import { git } from '../../test/space-fixtures.ts';
import { putRecord } from '../../test/task-fixtures.ts';
import { readThread, scanThreads } from './threads.ts';

type Setup = Pick<ReturnType<typeof ownMachine>, 'base' | 'host' | 'repo' | 'sessions' | 'calls'>;

const byName = (name: string) => ['--name', name, 'Find', 'the cause', '--done-when', 'it is named'];
const asks = (summary = 'A field') => ['new', '--to', 'tools', '--summary', summary];
const LEADS = /^This worker leads its Task: it is the owner of the parts that it started, and it still does its own part itself, in (its own worktree|the main checkout, where it changes no file)\. /m;

/** The newest session as the worker of `task`: its environment, its folder and what it reads of its Task. */
function asLeader(setup: Setup, task: string, dir: string) {
	const { id } = setup.sessions.at(-1)!;
	const env = agentEnv(setup.base, id, 'worker');
	const header = (of = task): TaskHeader | undefined => readRecord(setup.repo.main, of, setup.base)?.header;
	const starts = async (source: string): Promise<string> => {
		const event = { harness: 'fake', name: 'session.start', source, sessionId: 's', cwd: dir } as CoreEvent;
		return (await dispatch(event, modulesOf(setup.host), handlerContext(dir, env))).context.join('\n');
	};
	return { id, env, task, dir, header, starts, run: (argv: string[], stdin = '') => cli(setup.host, dir, env, argv, stdin) };
}

/** A worker of the main session i1, on the branch feat/own or with the name why-slow. */
async function leader(kind: 'branch' | 'name' = 'branch') {
	const setup = ownMachine();
	const { error } = await worker(setup.infra, setup.main, kind === 'branch' ? ownArgs() : byName('why-slow'), setup.host);
	assert.equal(error, undefined);
	setup.calls.length = 0;
	return { ...setup, own: kind === 'branch' ? asLeader(setup, 'feat-own', setup.worktree) : asLeader(setup, 'why-slow', setup.repo.main) };
}

for (const kind of ['branch', 'name'] as const) {
	test(`a worker with a ${kind} that starts a worker and a request leads its Task, gets their results and reports the whole once`, async () => {
		const { base, host, sessions, calls, told, tools, repo, own } = await leader(kind);
		const { parts: none, updated: _, ...before } = own.header()!;
		assert.equal(none, undefined);
		assert.doesNotMatch(await own.starts('clear'), LEADS, 'a worker with no parts hears nothing of them');

		const gave = await worker(own.dir, own.env, ownArgs('feat/second'), host);
		assert.equal(gave.error, undefined);
		assert.match(gave.out, new RegExp(`^Task ${own.task} lists it as a part\\.\nThis worker leads its Task`, 'm'));
		assert.match(gave.out, /until then you can end your turn with the Task open/);
		const second = sessions.at(-1)!.id;
		const asked = await request(own.dir, own.env, asks(), 'What: …', host);
		assert.equal(asked.error, undefined);
		assert.match(asked.out, new RegExp(`^Task ${own.task} lists it as a part\\.$`, 'm'));
		assert.doesNotMatch(asked.out, LEADS, 'it is told so once');
		const { updated: __, ...listing } = own.header()!;
		assert.deepEqual(listing, { ...before, parts: [{ task: 'feat-second' }, { thread: 'a-field' }] }, 'its Task is as it was beside the list');
		assert.deepEqual(own.header('feat-second')?.starter, named(own.id));
		assert.equal(readThread([memoryHome(base)], 'a-field').hops, 1);
		assert.equal(sessions.find(({ id }) => id === own.id)?.role, 'worker');

		for (const source of ['clear', 'compact']) {
			const heard = await own.starts(source);
			assert.equal(LEADS.exec(heard)?.[1], kind === 'branch' ? 'its own worktree' : 'the main checkout, where it changes no file', source);
			assert.equal(heard.split('Task feat-second (open)').length, 2, `${source}: each part once`);
			assert.match(heard, /Request a-field to Agent tools \(open\)/, source);
		}

		calls.length = 0;
		const tree = join(repo.dir, 'proj.worktrees', 'feat-second');
		assert.equal((await cli(host, tree, agentEnv(base, second, 'worker'), ['task', 'close'], '**Done when:** holds — merged as abc123\n')).error, undefined);
		assert.deepEqual(calls.map((call) => call.slice(0, 2)), [['prompt', own.id], ['retire', second]]);
		assert.match(promptsOf(calls)[0]!, /^kalfa worker result: Task feat-second closed \(Done when holds\)/);
		assert.ok(promptsOf(calls).every(isAgentPrompt));
		assert.equal(own.header()?.status, 'open');

		calls.length = 0;
		const receiver = agentEnv(base, 't1', 'request', 'tools');
		await request(tools, receiver, ['take', 'a-field'], '', host);
		await request(tools, receiver, ['answer', 'a-field'], 'Merged as def456.', host);
		assert.deepEqual(calls.map((call) => call.slice(0, 2)), [['prompt', own.id]]);
		await request(own.dir, own.env, ['done', 'a-field'], '', host);

		calls.length = 0;
		const closed = await own.run(['task', 'close'], '**Done when:** holds — both work together\n');
		assert.equal(closed.error, undefined);
		assert.deepEqual(calls.map((call) => call.slice(0, 2)), [['retire', own.id]]);
		assert.deepEqual(told.map((each) => each.slice(0, 2)), [['infra', 'i1']], 'one report, to the session that started it');
	});
}

test('a worker from a card leads too, its part comes from a card as well, and both are guided', async () => {
	const setup = await ready();
	assert.equal((await setup.byHost(['--branch', 'feat/own'])).code, 0);
	const own = asLeader(setup, 'feat-own', setup.worktree);
	await setup.apply({ add: { id: 'aa02', key: KEY, title: 'Light', goal: 'Make it light', doneWhen: 'It is light', kind: 'small' } });
	await setup.set({ state: 'ready' }, 'aa02');
	const gave = await worker(own.dir, own.env, ['--note', 'aa02', '--branch', 'feat/light'], setup.host);
	assert.equal(gave.error, undefined);
	assert.match(gave.out, /^Task feat-own lists it as a part\.\nThis worker leads its Task/m);
	assert.deepEqual(own.header()?.parts, [{ task: 'feat-light' }]);
	assert.deepEqual([own.header('feat-light')?.goal, own.header('feat-light')?.starter, own.header('feat-light')?.mode], ['Make it light', named(own.id), undefined]);
	assert.deepEqual((await setup.get('aa02')).task, { id: 'feat-light' });
});

test('the parts of an autonomous worker are autonomous, the first one too, and it may end its turn while they run', async () => {
	const setup = await marked();
	const { base, calls, host, root, sessions, start } = setup;
	assert.equal((await start(FIRST)).error, undefined);
	const own = asLeader(setup, 'feat-one', join(setup.repo.dir, 'proj.worktrees', 'feat-one'));
	calls.length = 0;
	const gave = await worker(own.dir, own.env, byName('part-one'), host);
	assert.equal(gave.error, undefined);
	assert.match(gave.out, /you can end your turn with the Task open[\s\S]*Its workers are autonomous too/);
	assert.match(promptsOf(calls)[0]!, /This Task is autonomous/);
	assert.equal(modeInWork(readRecord(root, 'part-one', base)!, KEY, base), 'autonomous');
	const heard = await own.starts('clear');
	for (const says of [LEADS, /This Task is autonomous/, /Its workers are autonomous too/, /Task part-one \(open\)/]) assert.match(heard, says);

	const part = asLeader(setup, 'part-one', root);
	assert.doesNotMatch(await part.starts('clear'), /Its workers are autonomous too/);
	calls.length = 0;
	assert.equal((await part.run(['task', 'close'], DONE)).error, undefined);
	assert.deepEqual(calls[0]?.slice(0, 2), ['prompt', own.id]);
	assert.equal(sessions.some(({ id }) => id === own.id), true);

	await setup.set({ mode: null });
	calls.length = 0;
	assert.equal((await worker(own.dir, own.env, byName('part-two'), host)).error, undefined);
	assert.equal(own.header('part-two')?.mode, undefined, 'once the user made the work guided, a new part is guided');
});

test('a part starts no parts: each kind is refused before anything is made, with who starts it instead', async () => {
	const setup = await marked();
	const { base, infra, main, repo, root, host, calls, sessions, tools } = setup;
	await orchestrator(infra, main, ['--name', 'both', 'Both', '--done-when', 'it works'], host);
	const orchestrating = agentEnv(base, sessions.at(-1)!.id, 'orchestrator');
	await worker(root, orchestrating, ownArgs('feat/of-both'), host);
	const ofOrchestrator = asLeader(setup, 'feat-of-both', join(repo.dir, 'proj.worktrees', 'feat-of-both'));
	await worker(infra, main, ownArgs('feat/lead'), host);
	const lead = asLeader(setup, 'feat-lead', join(repo.dir, 'proj.worktrees', 'feat-lead'));
	await worker(lead.dir, lead.env, byName('of-lead'), host);
	const ofWorker = asLeader(setup, 'of-lead', root);
	await request(tools, agentEnv(base, 't1', 'main', 'tools'), ['new', '--to', 'infra', '--summary', 'Work here'], 'x', host);
	const receiver = agentEnv(base, 'r1', 'request');
	await request(infra, receiver, ['take', 'work-here'], '', host);
	assert.equal((await request(infra, receiver, ['worker', 'work-here', ...ownArgs('feat/of-thread')], '', host)).error, undefined);
	const ofThread = asLeader(setup, 'feat-of-thread', join(repo.dir, 'proj.worktrees', 'feat-of-thread'));

	const made = () => [
		calls.length,
		git(root, 'for-each-ref', '--format=%(refname)'),
		git(root, 'worktree', 'list'),
		scanThreads([memoryHome(base)]).threads.map(({ id }) => id),
		['feat-more', 'more'].map((id) => !!readRecord(root, id, base)),
	];
	const before = made();
	const note = await setup.get();
	const owners: [typeof lead, RegExp][] = [
		[ofOrchestrator, /Its owner is the session of Task both: .*, which starts it$/],
		[ofWorker, /Its owner is the session of Task feat-lead: .*, which starts it$/],
		[ofThread, /Its owner is the request session of thread work-here: .*, which starts it with kalfa agents worker --for work-here or kalfa agents request new --for work-here$/],
	];
	for (const [part, owner] of owners) {
		const tries = {
			branch: await worker(part.dir, part.env, ownArgs('feat/more'), host),
			name: await worker(part.dir, part.env, byName('more'), host),
			card: await worker(part.dir, part.env, ['--note', 'aa01', '--branch', 'feat/more'], host),
			request: await request(part.dir, part.env, asks('More'), 'x', host),
		};
		for (const [kind, { error = 'it was not refused' }] of Object.entries(tries)) {
			assert.match(error, new RegExp(`^Task ${part.task} of this session is a part of other work, and a part starts no parts\\.`), `${part.task}, ${kind}`);
			assert.match(error, /tell it what else there is to do in the close of Task/);
			assert.match(error, owner, `${part.task}, ${kind}`);
		}
		assert.equal(part.header()?.parts, undefined);
	}
	assert.deepEqual(made(), before);
	assert.deepEqual(await setup.get(), note);
});

test('a worker that started its Task itself is no part: with a branch it leads, and with none its request is in no list', async () => {
	const { base, host, infra, repo, sessions } = ownMachine();
	sessions.push({ id: 'h1', dir: infra, agent: 'infra', role: 'worker' });
	const env = agentEnv(base, 'h1', 'worker');
	assert.match((await request(repo.main, env, asks('Too early'), 'x', host)).error ?? '', /^this worker session has no Task here to list the part in/);
	assert.equal((await cli(host, repo.main, env, ['task', 'start', 'Look', '--done-when', 'it is seen', '--task', 'look'])).error, undefined);
	const asked = await request(repo.main, env, asks(), 'x', host);
	assert.equal(asked.error, undefined);
	assert.doesNotMatch(asked.out, /lists it as a part/);
	assert.equal(readRecord(repo.main, 'look', base)?.header.parts, undefined);

	git(repo.main, 'checkout', '-q', '-b', 'feat/by-hand');
	assert.equal((await cli(host, repo.main, env, ['task', 'start', 'By hand', '--done-when', 'it is done'])).error, undefined);
	assert.match((await request(repo.main, env, asks('Another'), 'x', host)).out, /^Task feat-by-hand lists it as a part\.$/m);
	assert.deepEqual(readRecord(repo.main, 'feat-by-hand', base)?.header.parts, [{ thread: 'another' }]);
});

test('a close with a part still open ends the work as an orchestrator\'s does, and the result of that part finds the main session', async () => {
	const { base, host, sessions, calls, told, repo, own } = await leader();
	await worker(own.dir, own.env, byName('late'), host);
	const late = sessions.at(-1)!.id;
	calls.length = 0;
	const closed = await own.run(['task', 'close'], '**Done when:** not met — the rest is left\n');
	assert.equal(closed.error, undefined);
	assert.deepEqual(calls.map((call) => call.slice(0, 2)), [['retire', own.id]]);
	const refused = await worker(own.dir, own.env, ownArgs('feat/more'), host);
	assert.match(refused.error ?? '', /^Task feat-own of this worker session is closed, so it starts no new part$/);

	end(sessions, own.id);
	calls.length = 0;
	assert.equal((await cli(host, repo.main, agentEnv(base, late, 'worker'), ['task', 'close'], '**Done when:** holds — found\n')).error, undefined);
	assert.deepEqual(promptsOf(calls), []);
	assert.equal(told.at(-1)?.[0], 'infra');
	assert.match(told.at(-1)?.[2] ?? '', /late/);
});

test('a worker with a name that leads and an orchestrator in one checkout keep their own Tasks and their roles', async () => {
	const setup = await leader('name');
	const { base, infra, main, host, sessions, repo, own } = setup;
	await orchestrator(infra, main, ['--name', 'both', 'Both', '--done-when', 'it works'], host);
	const orchestrating = agentEnv(base, sessions.at(-1)!.id, 'orchestrator');
	await worker(own.dir, own.env, ownArgs('feat/one'), host);
	await worker(repo.main, orchestrating, ownArgs('feat/two'), host);
	const taskOf = async (env: NodeJS.ProcessEnv) => JSON.parse((await cli(host, repo.main, env, ['task', 'show', '--json'])).out).task;
	assert.equal((await own.run(['section', 'close', 'A note', '--task', 'both'], '**Done:** x\n')).error, undefined);
	assert.deepEqual([(await taskOf(own.env)).id, (await taskOf(orchestrating)).id], ['why-slow', 'both'], 'a note in the other Task takes it from nobody');
	assert.deepEqual([(await taskOf(own.env)).parts[0].id, (await taskOf(orchestrating)).parts[0].id], ['feat-one', 'feat-two']);

	end(sessions, own.id);
	const again = await worker(infra, main, byName('why-slow'), host);
	assert.equal(again.error, undefined, 'the same command starts a worker again on a Task that has parts');
	assert.deepEqual(readRecord(repo.main, 'why-slow', base)?.header.parts, [{ task: 'feat-one' }]);
	const taken = await worker(infra, main, byName('both'), host);
	assert.match(taken.error ?? '', /both/, 'and takes over no orchestrator\'s Task');
});

test('task list --json gives the parts of each Task as task show --json does, and none where there are none', async () => {
	const { base, host, repo, own } = await leader();
	await worker(own.dir, own.env, ownArgs('feat/second'), host);
	await request(own.dir, own.env, asks(), 'x', host);
	const second = readRecord(repo.main, 'feat-second', base)!;
	putRecord(repo.main, { ...second, header: { ...second.header, status: 'closed', closed: '2026-12-31' }, close: new Map([['Done when', 'not met — no API'], ['Next', 'The API.']]) }, base);
	const shown = JSON.parse((await own.run(['task', 'show', '--json'])).out).task.parts;
	assert.deepEqual(shown, [
		{ kind: 'task', id: 'feat-second', status: 'closed', title: 'Make my change', verdict: 'not met', next: 'The API.' },
		{ kind: 'thread', id: 'a-field', status: 'open', title: 'A field', to: 'tools' },
	]);
	for (const all of [[], ['--all']]) {
		const { tasks } = JSON.parse((await cli(host, repo.main, base, ['task', 'list', '--json', ...all])).out) as { tasks: { id: string; parts?: unknown }[] };
		const listed = tasks.find(({ id }) => id === 'feat-own')!;
		assert.deepEqual(listed.parts, shown);
		for (const other of tasks.filter(({ id }) => id !== 'feat-own')) assert.equal('parts' in other, false, other.id);
	}
});

test('a Task with parts and a name takes no branch later, since a branch says that a worker has it', async () => {
	const { host, own } = await leader('name');
	await request(own.dir, own.env, asks(), 'x', host);
	const before = own.header();
	const { error } = await own.run(['task', 'update', '--add-branch', 'feat/late']);
	assert.match(error ?? '', /parts/);
	assert.deepEqual(own.header(), before);
});
