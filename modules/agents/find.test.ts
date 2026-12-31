import assert from 'node:assert/strict';
import { mkdirSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import type { FoundJson } from './json.ts';
import type { AgentHost } from '../../src/core/agent-host.ts';
import { KalfaError } from '../../src/core/errors.ts';
import { projectLayerOfKey } from '../../src/core/memory/home.ts';
import { memoryHome } from '../../src/core/memory/homes.ts';
import { parseShortId, requestShortId, requestShortIds, taskShortId } from '../../src/core/short-id.ts';
import { archiveOf, readRecord } from '../../src/core/task-store.ts';
import { captureIo, machineNamed, tempDir } from '../../test/helpers.ts';
import { agentEnv, cli, end, fakeHost, handlerContext, inSession, machine, named, orchestrator, ownArgs, ownClose, ownMachine, request, worker } from '../../test/request-fixtures.ts';
import { cloned, git } from '../../test/space-fixtures.ts';
import { putRecord } from '../../test/task-fixtures.ts';
import { findCommand } from './command.ts';
import { sessionStartHandler } from './handlers.ts';
import { readThread, writeThread } from './threads.ts';

const INFRA = 'github.com/o/infra';
const CLONE = 'local/proj';
const PINNED = { task: 'k8t3', request: { asker: 'x4a2', receiver: 'a8k3' } };

async function find(cwd: string, env: NodeJS.ProcessEnv, args: string[], host?: AgentHost) {
	const io = captureIo(cwd, env);
	try {
		await findCommand(() => host).run(args, io);
		return { out: io.stdout.join('\n'), err: io.stderr.join('\n'), error: '' };
	} catch (error) {
		if (!(error instanceof KalfaError)) throw error;
		return { out: io.stdout.join('\n'), err: io.stderr.join('\n'), error: error.message };
	}
}

async function findJson(cwd: string, env: NodeJS.ProcessEnv, shortId: string, host?: AgentHost): Promise<FoundJson[]> {
	const { out, error } = await find(cwd, env, [shortId, '--json'], host);
	assert.equal(error, '');
	const document = JSON.parse(out);
	assert.deepEqual([document.schema, document.shortId, document.problems], [2, shortId, []]);
	return document.found;
}

function onMachineTwo(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
	const config = tempDir();
	mkdirSync(join(config, 'kalfa'));
	writeFileSync(join(config, 'kalfa', 'config.yaml'), 'schema: 1\nmachine: two\nmodules: [agents]\n');
	return { ...env, XDG_CONFIG_HOME: config, XDG_CACHE_HOME: tempDir() };
}

function twoTasksWithOneShortId(project: string): [string, string] {
	const seen = new Map<string, string>();
	for (let n = 0; ; n++) {
		const task = `task-${n}`;
		const shortId = taskShortId(project, task);
		const other = seen.get(shortId);
		if (other) return [other, task];
		seen.set(shortId, task);
	}
}

test('a short id is letter, digit, letter, digit, with none that looks like another, and stays as it is', () => {
	const ids = Array.from({ length: 5000 }, (_, n) => taskShortId(INFRA, `task-${n}`));
	assert.ok(ids.every((id) => /^[a-hjkmnp-z][2-9][a-hjkmnp-z][2-9]$/.test(id)));
	assert.equal(new Set(ids.map((id) => id[0])).size, 23);
	assert.equal(new Set(ids.map((id) => id[1])).size, 8);
	assert.deepEqual([taskShortId('github.com/o/app', 'feat-x'), requestShortIds('a-database')], [PINNED.task, PINNED.request]);
	assert.deepEqual(['M3E3', ' m3e3 ', 'm3e', 'm3e33', '3m3e', 'i3e3', 'm0e3', 'm1e3', 'l3o3', ''].map(parseShortId), ['m3e3', 'm3e3', ...Array(8).fill(undefined)]);
});

test('a Task has one short id in each worktree and in a clone on another machine', async () => {
	const ids = [];
	for (const name of ['one', 'two']) {
		const env = machineNamed(name);
		const { main } = cloned();
		git(main, 'remote', 'set-url', 'origin', 'git@github.com:o/infra.git');
		const tree = join(tempDir(), 'tree');
		git(main, 'worktree', 'add', '-q', tree, '-b', 'feat/x');
		putRecord(main, { id: 'feat-x', header: { schema: 1, goal: 'X', branch: 'feat/x', status: 'open', started: '2026-12-29' }, sections: [] }, env);
		for (const cwd of [main, tree]) {
			const { host } = fakeHost();
			ids.push(JSON.parse((await cli(host, cwd, env, ['task', 'list', '--json'])).out).tasks[0].shortId);
			ids.push(JSON.parse((await cli(host, cwd, env, ['task', 'show', '--task', 'feat-x', '--json'])).out).task.shortId);
			for (const args of [['task', 'list'], ['task', 'show', '--task', 'feat-x'], ['task', 'show', '--handoff', '--task', 'feat-x']]) ids.push(/\b[a-z][2-9][a-z][2-9]\b/.exec((await cli(host, cwd, env, args)).out)?.[0]);
		}
	}
	assert.deepEqual([...new Set(ids)], [taskShortId(INFRA, 'feat-x')]);
	assert.equal(ids.length, 20);
});

test('a worker on a branch is found from the folder of another repository, also in upper case, with the session that its record does not name', async () => {
	const setup = ownMachine();
	const start = await worker(setup.infra, setup.main, ownArgs(), setup.host);
	const shortId = taskShortId(CLONE, 'feat-own');
	assert.match(start.out, new RegExp(`^Its short id is ${shortId}:`, 'm'));
	assert.equal(readRecord(setup.repo.main, 'feat-own', setup.base)!.header.session, undefined);
	Object.assign(setup.sessions.at(-1)!, { name: 'The change', doing: 'working' });

	const [found, ...others] = await findJson(setup.app, setup.base, shortId, setup.host);
	assert.deepEqual(others, []);
	const { record, ...task } = found!.task!;
	assert.match(record, /feat-own\.md$/);
	assert.deepEqual({ ...found, task }, { kind: 'worker', open: true, project: CLONE, task: { id: 'feat-own', goal: 'Make my change', status: 'open', branch: 'feat/own' }, session: { ...named('new3'), name: 'The change', role: 'worker', lives: true, state: 'working' } });
	const { out } = await find(tempDir(), setup.base, [shortId.toUpperCase()], setup.host);
	assert.match(out, new RegExp(`^${shortId} · Task feat-own\\n`));
	assert.match(out, /^session +"The change", booster session new3 on one \(worker\); it lives and is at work$/m);

	end(setup.sessions, 'new3');
	assert.deepEqual((await findJson(setup.app, setup.base, shortId, setup.host))[0]!.session, { ...named('new3'), role: 'worker', lives: false });
	assert.equal((await findJson(setup.app, setup.base, shortId))[0]!.session?.lives, undefined, 'without an answer of the host it is not known');
});

test('a worker with a name and an orchestrator are found by the session in their record', async () => {
	const setup = ownMachine();
	const starts = [await worker(setup.infra, setup.main, ['--name', 'why-slow', 'Find it', '--done-when', 'it is found'], setup.host), await orchestrator(setup.infra, setup.main, ['--name', 'both', 'Both', '--done-when', 'it works'], setup.host)];
	for (const [i, [task, kind, id]] of ([['why-slow', 'worker', 'new3'], ['both', 'orchestrator', 'new4']] as const).entries()) {
		const shortId = taskShortId(CLONE, task);
		assert.match(starts[i]!.out, new RegExp(`^Its short id is ${shortId}:`, 'm'));
		const [found] = await findJson(setup.app, setup.base, shortId, setup.host);
		assert.deepEqual([found!.kind, found!.task!.id, found!.session], [kind, task, { ...named(id), role: kind, lives: true }]);
	}
});

test('a session that its host keeps while its program does not run sleeps and has not ended, and find says who starts it again', async () => {
	const setup = ownMachine();
	await worker(setup.infra, setup.main, ownArgs(), setup.host);
	await orchestrator(setup.infra, setup.main, ['--name', 'both', 'Both', '--done-when', 'it works'], setup.host);
	for (const [task, role] of [['feat-own', 'worker'], ['both', 'orchestrator']] as const) {
		const shortId = taskShortId(CLONE, task);
		const listed = setup.sessions.find((session) => session.role === role)!;
		const said = async () => [(await findJson(setup.app, setup.base, shortId, setup.host))[0]!.session, /^session .*; (.*)$/m.exec((await find(setup.app, setup.base, [shortId], setup.host)).out)?.[1]];
		const session = { ...named(listed.id), role };
		Object.assign(listed, { doing: 'idle', ended: true });
		assert.deepEqual(await said(), [{ ...session, lives: true, rests: 'asleep' }, 'it sleeps, and a prompt wakes it']);
		listed.needsUser = true;
		assert.deepEqual(await said(), [{ ...session, lives: true, rests: 'stopped' }, 'its program has ended, and only the user can start it again, in the session host']);
		Object.assign(listed, { ended: undefined, needsUser: undefined });
		assert.deepEqual(await said(), [{ ...session, lives: true, state: 'idle' }, 'it lives and is idle']);
	}
	end(setup.sessions, 'new4');
	assert.match((await find(setup.app, setup.base, [taskShortId(CLONE, 'both')], setup.host)).out, /^session .*; it has ended$/m);
});

test('a worker with a name that leads its Task is found as a worker, by the role of its session', async () => {
	const setup = ownMachine();
	await worker(setup.infra, setup.main, ['--name', 'why-slow', 'Find it', '--done-when', 'it is found'], setup.host);
	const { id } = setup.sessions.at(-1)!;
	assert.equal((await worker(setup.repo.main, agentEnv(setup.base, id, 'worker'), ownArgs(), setup.host)).error, undefined);
	const [found] = await findJson(setup.app, setup.base, taskShortId(CLONE, 'why-slow'), setup.host);
	assert.deepEqual([found!.kind, found!.session], ['worker', { ...named(id), role: 'worker', lives: true }]);
});

test('a Task that a session took as its own is found with that session, and one that nobody has with none', async () => {
	const setup = ownMachine();
	git(setup.repo.main, 'checkout', '-q', '-b', 'feat/by-hand');
	const header = { schema: 1 as const, goal: 'By hand', status: 'open' as const, started: '2026-12-29' };
	putRecord(setup.repo.main, { id: 'feat-by-hand', header: { ...header, branch: 'feat/by-hand' }, sections: [] }, setup.base);
	putRecord(setup.repo.main, { id: 'feat-left', header: { ...header, branch: 'feat/left' }, sections: [] }, setup.base);
	setup.sessions.push({ id: 'h1', dir: setup.repo.main });
	const [byHand] = await findJson(setup.app, setup.base, taskShortId(CLONE, 'feat-by-hand'), setup.host);
	assert.deepEqual([byHand!.kind, byHand!.session], ['task', { ...named('h1'), lives: true }]);
	const [left] = await findJson(setup.app, setup.base, taskShortId(CLONE, 'feat-left'), setup.host);
	assert.deepEqual([left!.session, left!.elsewhere], [undefined, undefined]);
});

test('a closed Task keeps its short id, also after it left for the archive', async () => {
	const setup = ownMachine();
	await ownClose(setup, setup.main, 'holds — merged as abc123');
	const { path } = readRecord(setup.repo.main, 'feat-own', setup.base)!;
	const archived = join(archiveOf(projectLayerOfKey(memoryHome(setup.base), CLONE)).tasks, 'feat-own.md');
	mkdirSync(dirname(archived), { recursive: true });
	renameSync(path, archived);
	const [found] = await findJson(setup.app, setup.base, taskShortId(CLONE, 'feat-own'), setup.host);
	assert.deepEqual([found!.open, found!.task!.status, found!.task!.record], [false, 'closed', archived]);
});

test('each side of a request has a short id of its own, which finds its Agent and its session', async () => {
	const { base, app, infra } = machine();
	const { host, sessions } = fakeHost([{ id: 'w1', dir: app, agent: 'work', role: 'main' }], { [INFRA]: infra, 'github.com/o/app': app });
	await request(app, inSession(base, 'w1'), ['new', '--to', 'infra', '--summary', 'A database'], 'Please.', host);
	const taker = sessions.at(-1)!.id;
	await request(infra, inSession(base, taker), ['take', 'a-database'], '', host);

	const ids = requestShortIds('a-database');
	assert.notEqual(ids.asker, ids.receiver);
	const listed = await request(app, base, ['list', '--json']);
	assert.deepEqual(JSON.parse(listed.out).requests[0].shortIds, ids);
	assert.deepEqual(JSON.parse((await request(app, base, ['show', 'a-database', '--json'])).out).request.shortIds, ids);
	assert.ok((await request(app, base, ['list'])).out.includes(`work ${ids.asker} → infra ${ids.receiver}`));

	const about = { id: 'a-database', summary: 'A database', status: 'taken', from: 'work', to: 'infra' };
	const next = 'Agent infra does the work and answers';
	assert.deepEqual(await findJson(tempDir(), base, ids.asker, host), [{ kind: 'request', open: true, agent: 'work', project: 'github.com/o/app', request: { ...about, side: 'asker' }, next, session: { ...named('w1'), role: 'main', lives: true } }]);
	assert.deepEqual(await findJson(tempDir(), base, ids.receiver, host), [{ kind: 'request', open: true, agent: 'infra', project: INFRA, request: { ...about, side: 'receiver' }, next, session: { ...named(taker), role: 'request', lives: true } }]);
	assert.match((await find(tempDir(), base, [ids.receiver], host)).out, /^kind +request session, the side of the receiver$/m);

	const thread = readThread([memoryHome(base)], 'a-database');
	writeThread({ ...thread, sessions: { ...thread.sessions, asker: named('w2') } }, 'a second session of the asker');
	const askerOf = async () => (await findJson(tempDir(), base, ids.asker, host))[0]!.session;
	sessions.push({ id: 'w2', dir: app, agent: 'work', role: 'request', ended: true });
	assert.deepEqual(await askerOf(), { ...named('w1'), role: 'main', lives: true }, 'the one that is awake comes before the one that sleeps');
	end(sessions, 'w1');
	assert.deepEqual(await askerOf(), { ...named('w2'), role: 'request', lives: true, rests: 'asleep' });
});

test('of work that another machine holds it says which one, and not whether the session lives, also when a session here has the same id', async () => {
	const setup = ownMachine();
	await worker(setup.infra, setup.main, ownArgs(), setup.host);
	await orchestrator(setup.infra, setup.main, ['--name', 'both', 'Both', '--done-when', 'it works'], setup.host);
	await request(setup.app, inSession(setup.base, 'w1'), ['new', '--to', 'infra', '--summary', 'A database'], 'Please.', setup.host);
	const two = onMachineTwo(setup.base);
	const here = fakeHost([{ id: 'new4', dir: setup.app, agent: 'work', doing: 'idle' }]).host;

	const [onBranch] = await findJson(setup.app, two, taskShortId(CLONE, 'feat-own'), here);
	assert.deepEqual([onBranch!.elsewhere, onBranch!.session], ['one', undefined]);
	assert.match((await find(setup.app, two, [taskShortId(CLONE, 'feat-own')], here)).out, /^session +none is known here; the work is on one, another machine$/m);

	const [whole] = await findJson(setup.app, two, taskShortId(CLONE, 'both'), here);
	assert.deepEqual([whole!.elsewhere, whole!.session], ['one', { ...named('new4'), role: 'orchestrator' }]);
	assert.match((await find(setup.app, two, [taskShortId(CLONE, 'both')], here)).out, /^session +booster session new4 on one, another machine; whether it lives is not known here$/m);

	const [asker] = await findJson(setup.app, two, requestShortId('a-database', 'asker'), here);
	assert.deepEqual([asker!.elsewhere, asker!.session], ['one', named('w1')]);
});

test('when two pieces of work have one short id, both are shown, the open one first, and the user says which', async () => {
	const { base, infra, app } = machine();
	const [closed, open] = twoTasksWithOneShortId(INFRA);
	const shortId = taskShortId(INFRA, open);
	const header = { schema: 1 as const, started: '2026-12-29' };
	putRecord(infra, { id: closed, header: { ...header, goal: 'The ended work', status: 'closed', closed: '2026-12-29' }, sections: [] }, base);
	putRecord(infra, { id: open, header: { ...header, goal: 'The open work', status: 'open' }, sections: [] }, base);
	assert.deepEqual((await findJson(app, base, shortId)).map(({ open, agent, task }) => [open, agent, task!.goal]), [[true, 'infra', 'The open work'], [false, 'infra', 'The ended work']]);
	const { out } = await find(app, base, [shortId]);
	assert.match(out, new RegExp(`^2 pieces of work have the short id ${shortId}\\. Ask the user which one is meant[^]*Task ${open}\\n[^]*Task ${closed}\\n`));
});

test('a text of another form is refused with the form, and an id that nothing has is an error', async () => {
	const { base, app } = machine();
	for (const args of [['feat-own'], ['m0e3'], ['m3e'], [], ['m3e3', 'k7p2']]) assert.notEqual((await find(app, base, args)).error, '', args.join(' '));
	assert.match((await find(app, base, ['m0e3'])).error, /^'m0e3' is no short id: a short id is letter, digit, letter, digit, such as m3e3, with no i, l, o, 0 or 1$/);
	assert.match((await find(app, base, ['m3e3'])).error, /^no worker, orchestrator, Task or request session has the short id m3e3\n/);
});

test('the session start tells a worker, an orchestrator and a request session its short id, and a main session none', async () => {
	const setup = ownMachine();
	await worker(setup.infra, setup.main, ownArgs(), setup.host);
	await worker(setup.infra, setup.main, ['--name', 'why-slow', 'Find it', '--done-when', 'it is found'], setup.host);
	await orchestrator(setup.infra, setup.main, ['--name', 'both', 'Both', '--done-when', 'it works'], setup.host);
	await request(setup.app, inSession(setup.base, 'w1'), ['new', '--to', 'infra', '--summary', 'A database'], 'Please.', setup.host);
	const told = async (cwd: string, id: string, role: string) => {
		const result = await sessionStartHandler(() => setup.host)({ name: 'session.start', source: 'startup', session: 's', cwd } as never, handlerContext(cwd, agentEnv(setup.base, id, role)));
		return /^The short id of this session is (\S+)\./m.exec(result?.context ?? '')?.[1];
	};
	assert.equal(await told(setup.worktree, 'new3', 'worker'), taskShortId(CLONE, 'feat-own'));
	assert.equal(await told(setup.repo.main, 'new4', 'worker'), taskShortId(CLONE, 'why-slow'));
	assert.equal(await told(setup.repo.main, 'new5', 'orchestrator'), taskShortId(CLONE, 'both'));
	assert.equal(await told(setup.repo.main, 'new6', 'request'), requestShortId('a-database', 'receiver'));
	assert.equal(await told(setup.repo.main, 'i1', 'main'), undefined);
});
