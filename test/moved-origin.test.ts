// A repository whose origin changes: kalfa asks where its memory goes, at each
// session start, and moves it only with the user's command.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { main } from '../src/cli/main.ts';
import { registryPath } from '../src/core/agents.ts';
import { projectLayerOfKey } from '../src/core/memory/home.ts';
import { homeOfKey, memoryHome } from '../src/core/memory/homes.ts';
import { readPlace, writePlace } from '../src/core/task-store.ts';
import { captureIo, gitRepo, seedRecord, tempDir } from './helpers.ts';

const OLD = 'github.com/old/app';
const NEW = 'github.com/new/app';
const urlOf = (key: string) => `https://${key}.git`;

function machine() {
	const env = { HOME: tempDir(), PATH: process.env.PATH, KALFA_HARNESS: 'reef', KALFA_HARNESS_SESSION: 's1' };
	const run = async (cwd: string, args: string[], stdin = '') => {
		const io = captureIo(cwd, env, stdin);
		const code = await main(args, io);
		return { code, out: io.stdout.join('\n'), err: io.stderr.join('\n') };
	};
	const ok = async (cwd: string, args: string[], stdin = '') => {
		const { code, out, err } = await run(cwd, args, stdin);
		assert.equal(code, 0, `${args.join(' ')}: ${err}`);
		return out;
	};
	const start = async (cwd: string, more: object = {}): Promise<string> =>
		JSON.parse(await ok(cwd, ['setup', 'event'], JSON.stringify({ protocol: 1, harness: 'reef', can: ['context-injection'], cwd, sessionId: 's1', event: 'session.start', source: 'startup', ...more }))).notice.join('\n');
	const tasks = async (cwd: string): Promise<string[]> => JSON.parse(await ok(cwd, ['planner', 'task', 'list', '--json'])).tasks.map(({ id }: { id: string }) => id);
	const startTask = (cwd: string, id: string) => ok(cwd, ['planner', 'task', 'start', `Work on ${id}`, '--done-when', 'it holds', '--task', id]);
	const share = (...list: string[]) => {
		const path = join(env.HOME, '.config/kalfa/config.yaml');
		mkdirSync(dirname(path), { recursive: true });
		writeFileSync(path, `schema: 2\nmachine: box\nmodules: [planner, memory, agents]\nsync-list: [${list.map((key) => `'${key}'`).join(', ')}]\n`);
	};
	const fileOf = (key: string, file: string) => join(projectLayerOfKey(homeOfKey(env, key), key).dir, file);
	return { env, run, ok, start, tasks, startTask, share, fileOf };
}

const git = (root: string, ...args: string[]) => execFileSync('git', ['-C', root, ...args], { stdio: 'pipe' });
const setOrigin = (root: string, key: string) => git(root, 'remote', 'set-url', 'origin', urlOf(key));

function cloneOf(key: string): string {
	const root = gitRepo({ '.gitignore': '.kalfa/\n' });
	git(root, 'remote', 'add', 'origin', urlOf(key));
	return root;
}

const seedTide = (env: NodeJS.ProcessEnv, key = OLD) => seedRecord(projectLayerOfKey(homeOfKey(env, key), key), 'tide', { type: 'fact', summary: 'The tide is high.' });

test('kalfa asks at each session start and moves nothing by itself; the command takes the records, the Tasks and the Agent along', async () => {
	const { env, ok, start, tasks, startTask, fileOf } = machine();
	const repo = cloneOf(OLD);
	seedTide(env);
	const registry = `schema: 1\nagents:\n  app:\n    store: ${OLD}\n  other:\n    store: ${OLD}-two\n`;
	writeFileSync(registryPath(memoryHome(env)), registry);
	assert.doesNotMatch(await start(repo), /its memory/);
	await startTask(repo, 'wall');

	setOrigin(repo, NEW);
	for (const _ of ['first', 'second']) assert.match(await start(repo), /this repository is github\.com\/new\/app now, and its memory is still under github\.com\/old\/app\. If this is the same repository at a new address, run kalfa memory move\. .*--leave/);
	assert.doesNotMatch(await start(repo, { subagent: true }), /its memory/);
	assert.deepEqual([existsSync(fileOf(OLD, 'tide.md')), existsSync(fileOf(NEW, 'tide.md')), readFileSync(registryPath(memoryHome(env)), 'utf8')], [true, false, registry]);
	assert.deepEqual(await tasks(repo), ['wall'], 'its Tasks stay in reach until then');

	assert.match(await ok(repo, ['memory', 'move', '--dry-run']), /^Would move the memory of github\.com\/old\/app to github\.com\/new\/app \(\d+ files\)$/);
	assert.equal(existsSync(fileOf(OLD, 'tide.md')), true);
	assert.match(await ok(repo, ['memory', 'move']), /^Moved the memory of github\.com\/old\/app to github\.com\/new\/app/);
	assert.deepEqual([existsSync(projectLayerOfKey(memoryHome(env), OLD).dir), existsSync(fileOf(NEW, 'tide.md'))], [false, true]);
	assert.equal(readFileSync(registryPath(memoryHome(env)), 'utf8'), registry.replace(`${OLD}\n  other`, `${NEW}\n  other`));
	assert.deepEqual(await tasks(repo), ['wall']);
	assert.doesNotMatch(await start(repo), /its memory/);
});

test('a move that the sync list stops is told until it is possible, and then offered', async () => {
	const { env, run, ok, start, share, fileOf } = machine();
	share(OLD);
	const repo = cloneOf(OLD);
	seedTide(env);
	await start(repo);
	setOrigin(repo, NEW);
	for (const _ of ['first', 'second']) assert.match(await start(repo), /its memory is still under github\.com\/old\/app\. It cannot move yet: the sync list puts the two in different Memory homes/);
	assert.match((await run(repo, ['memory', 'move'])).err, /the sync list puts the two in different Memory homes/);
	const old = fileOf(OLD, 'tide.md');
	assert.equal(existsSync(old), true);

	share(NEW);
	assert.match(await start(repo), /run kalfa memory move\./, 'also when the list names the new key in place of the old one');
	await ok(repo, ['memory', 'move']);
	assert.deepEqual([existsSync(old), existsSync(fileOf(NEW, 'tide.md'))], [false, true]);
	assert.equal(dirname(dirname(fileOf(NEW, 'x'))), dirname(dirname(old)).replace('/old', '/new'), 'in the Shared home');
});

test('another repository in the folder of an old one leaves the memory where it is, and begins with its own', async () => {
	const { env, ok, start, tasks, startTask, fileOf } = machine();
	const folder = cloneOf('github.com/me/first');
	seedTide(env, 'github.com/me/first');
	await start(folder);
	await startTask(folder, 'first-task');
	setOrigin(folder, 'github.com/other/second');
	assert.match(await start(folder), /its memory is still under github\.com\/me\/first/);

	assert.match(await ok(folder, ['memory', 'move', '--leave']), /^Left the memory of github\.com\/me\/first where it is/);
	assert.doesNotMatch(await start(folder), /its memory/);
	assert.deepEqual(await tasks(folder), []);
	await startTask(folder, 'second-task');
	assert.deepEqual(['github.com/me/first', 'github.com/other/second'].map((key) => ['tide.md', 'tasks/first-task.md', 'tasks/second-task.md'].map((file) => existsSync(fileOf(key, file)))), [[true, true, false], [false, false, true]]);
});

test('one clone cannot take the memory from another one of this machine that keeps the origin', async () => {
	const { env, run, ok, start, tasks, startTask, fileOf } = machine();
	const [fork, kept] = [cloneOf(OLD), cloneOf(OLD)];
	seedTide(env);
	await start(fork);
	await start(kept);
	await startTask(kept, 'wall');
	for (const change of [() => setOrigin(fork, 'github.com/me/app'), () => git(fork, 'remote', 'remove', 'origin')]) {
		change();
		assert.match(await start(fork), /its memory is still under github\.com\/old\/app/);
		assert.match((await run(fork, ['memory', 'move'])).err, new RegExp(`nothing was moved: ${kept} still has the memory of github\\.com/old/app and would lose it`));
	}
	assert.equal(existsSync(fileOf(OLD, 'tide.md')), true);

	git(fork, 'remote', 'add', 'origin', urlOf(NEW));
	setOrigin(kept, NEW);
	await ok(fork, ['memory', 'move']);
	assert.deepEqual([await tasks(fork), await tasks(kept), existsSync(fileOf(NEW, 'tide.md'))], [['wall'], ['wall'], true], 'both have it at the new address');
});

test('what was written under the new key before the answer stays, the session days are joined, and two texts of one file stop the move', async () => {
	const { env, run, ok, start, fileOf } = machine();
	const repo = cloneOf(OLD);
	seedTide(env);
	await start(repo);
	setOrigin(repo, NEW);
	await start(repo);
	const put = (key: string, file: string, text: string) => {
		mkdirSync(dirname(fileOf(key, file)), { recursive: true });
		writeFileSync(fileOf(key, file), text);
	};
	put(OLD, 'active-days/box', '2026-12-01\n2026-12-02\n');
	put(NEW, 'active-days/box', '2026-12-02\n2026-12-03\n');
	seedRecord(projectLayerOfKey(memoryHome(env), NEW), 'ebb', { type: 'fact', summary: 'The tide is low.' });
	seedRecord(projectLayerOfKey(memoryHome(env), NEW), 'tide', { type: 'fact', summary: 'Another tide.' });
	assert.match((await run(repo, ['memory', 'move'])).err, /nothing was moved: .* already has another text of tide\.md/);
	assert.equal(readFileSync(fileOf(OLD, 'active-days/box'), 'utf8'), '2026-12-01\n2026-12-02\n');

	writeFileSync(fileOf(NEW, 'tide.md'), readFileSync(fileOf(OLD, 'tide.md')));
	await ok(repo, ['memory', 'move']);
	assert.equal(readFileSync(fileOf(NEW, 'active-days/box'), 'utf8'), '2026-12-01\n2026-12-02\n2026-12-03\n');
	assert.deepEqual([existsSync(fileOf(NEW, 'ebb.md')), existsSync(fileOf(NEW, 'tide.md')), existsSync(projectLayerOfKey(memoryHome(env), OLD).dir)], [true, true, false]);
});

test('a move that nobody was asked about names its key, and a checkout finds the Tasks that another machine moved', async () => {
	const { env, run, ok, start, tasks, startTask } = machine();
	const repo = cloneOf(OLD);
	await startTask(repo, 'wall');
	setOrigin(repo, NEW);
	assert.match((await run(repo, ['memory', 'move'])).err, /name its key/);
	assert.match((await run(repo, ['memory', 'move', NEW])).err, /is the key that this repository has now/);
	assert.match((await run(repo, ['memory', 'move', 'github.com/no/body'])).err, /there is no memory under github\.com\/no\/body/);
	await ok(repo, ['memory', 'move', OLD]);

	writePlace(env, { checkout: repo, key: OLD, since: new Date().toISOString() });
	assert.deepEqual(await tasks(repo), []);
	await start(repo);
	assert.deepEqual([await tasks(repo), readPlace(env, repo)?.key], [['wall'], NEW]);
});
