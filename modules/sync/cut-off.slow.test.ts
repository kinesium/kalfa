// A sync that something ended half-way (ADR 0004): the next one goes on after what
// a dead git left, a git that lives keeps its locks, and no git goes on when
// kalfa is ended. The locks are those of a real git, which a hook ends or holds
// while it changes a ref.
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { basename, delimiter, join } from 'node:path';
import { test } from 'node:test';
import { tempDir } from '../../test/helpers.ts';
import { BIN, bin, bothWrote, GIT, gitInFront, NO_SETTINGS, run, start, until } from './cut-off-fixtures.ts';
import { git, type Machine, overSsh, recordText, twoMachines } from './sync-fixtures.ts';
import { exportHome } from './sync.ts';
import { exportDir, mergeDir, sentDir } from './sync-folder.ts';

const isAlive = (pid: number): boolean => {
	try {
		process.kill(pid, 0);
		return true;
	} catch {
		return false;
	}
};

const inGit = ({ home }: Machine, path: string): string => join(home, '.git', path);

/** What makes a git stop while it holds the locks of the refs that it changes; `then`: what the hook does there. */
function stopsThere(then: string): { options: string[]; env: NodeJS.ProcessEnv } {
	const hooks = tempDir();
	writeFileSync(join(hooks, 'reference-transaction'), `#!/bin/sh\n[ "$1" = prepared ] || exit 0\n${then}\n`, { mode: 0o755 });
	return { options: ['-c', `core.hooksPath=${hooks}`], env: { ...process.env, ...NO_SETTINGS } };
}

/** A git of a person in the home that stops while it holds the locks of a commit. */
function commitThat({ home }: Machine, then: string): { args: string[]; options: { cwd: string; env: NodeJS.ProcessEnv } } {
	const { options, env } = stopsThere(then);
	return { args: [...options, '-c', 'user.name=t', '-c', 'user.email=t@localhost', 'commit', '-q', '-a', '--allow-empty', '-m', 'by hand'], options: { cwd: home, env } };
}

/** Those of a commit; a machine that joined is on the branch of the remote. */
const LOCKS = ['index.lock', 'HEAD.lock', 'refs/heads/memory.lock'];

/** Ends a git with SIGKILL while it holds the locks of a commit. */
function killedCommit(machine: Machine): void {
	const { args, options } = commitThat(machine, 'kill -9 "$PPID"');
	assert.equal(spawnSync(GIT, args, options).signal, 'SIGKILL');
	assert.deepEqual(LOCKS.filter((lock) => existsSync(inGit(machine, lock))), LOCKS, 'the locks of the git that was killed');
}

/** Ends a git with SIGKILL while it fills a worktree of the sync. */
function killedWorktree(machine: Machine, dir: string): void {
	const [attributes, stop] = [inGit(machine, 'info/attributes'), join(tempDir(), 'stop')];
	writeFileSync(stop, '#!/bin/sh\npid=$PPID\nwhile [ "$pid" -gt 1 ]; do\n\tcase "$(ps -o comm= -p "$pid")" in *git*) all="$all $pid" ;; *sh) ;; *) break ;; esac\n\tpid=$(ps -o ppid= -p "$pid" | tr -d " ")\ndone\nkill -9 $all\n', { mode: 0o755 });
	mkdirSync(inGit(machine, 'info'), { recursive: true });
	mkdirSync(join(dir, '..'), { recursive: true });
	writeFileSync(attributes, '*.md filter=stop\n');
	assert.equal(spawnSync(GIT, ['-c', `filter.stop.smudge=${stop}`, 'worktree', 'add', '-q', '--detach', dir, 'HEAD'], { cwd: machine.home, env: { ...process.env, ...NO_SETTINGS, LC_ALL: 'C' } }).signal, 'SIGKILL');
	rmSync(attributes);
	assert.equal(readFileSync(inGit(machine, `worktrees/${basename(dir)}/locked`), 'utf8').trim(), 'initializing');
}

const killedMergeWorktree = (machine: Machine): void => killedWorktree(machine, mergeDir(machine.home));

test('the next run goes on after a git that was killed with the locks of a commit, and loses no change', async () => {
	const { one, two } = await bothWrote();
	writeFileSync(join(two.home, two.path('by-hand')), recordText('Not committed yet'));
	killedCommit(two);
	const { document } = await run(two, ['--limit', '20']);
	assert.deepEqual([document.state, document.block, document.reason], ['in-step', undefined, undefined]);
	assert.deepEqual(LOCKS.filter((lock) => existsSync(inGit(two, lock))), []);
	await one.synced();
	assert.deepEqual(one.state(), two.state());
	assert.equal(one.read(one.path('by-hand')), recordText('Not committed yet'));
});

const LEFT: Record<string, (machine: Machine) => void> = {
	...Object.fromEntries(LOCKS.map((left) => [left, (machine: Machine) => (killedCommit(machine), LOCKS.filter((lock) => lock !== left).forEach((lock) => rmSync(inGit(machine, lock))))])),
	'refs/remotes/kalfa/memory.lock': (machine) => writeFileSync(inGit(machine, 'refs/remotes/kalfa/memory.lock'), ''),
	'a merge worktree that is half made': killedMergeWorktree,
	'a merge worktree that git still has and whose folder is gone': (machine) => (killedMergeWorktree(machine), rmSync(mergeDir(machine.home), { recursive: true })),
};

for (const [left, leave] of Object.entries(LEFT)) {
	test(`the next run goes on after a killed one that left only this: ${left}`, async () => {
		const { one, two } = await bothWrote();
		leave(two);
		const { document } = await run(two, ['--limit', '20']);
		assert.deepEqual([document.state, document.block, document.changed], ['in-step', undefined, [two.path('one')]]);
		assert.deepEqual([...LOCKS, 'refs/remotes/kalfa/memory.lock', 'worktrees/merge'].filter((path) => existsSync(inGit(two, path))), []);
		await one.synced();
		assert.deepEqual(one.state(), two.state());
	});
}

test('a repaired merge outlives a kill at any point of the command that finishes it', async () => {
	const { one, two } = await twoMachines();
	one.write({ [one.path('same')]: recordText('The text of one') });
	await one.synced();
	two.write({ [two.path('same')]: recordText('The text of two') });
	assert.equal((await run(two)).document.block!.kind, 'merge');
	writeFileSync(join(mergeDir(two.home), two.path('same')), recordText('Both texts'));
	git(mergeDir(two.home), 'add', two.path('same'));
	const now = (more: Record<string, string>) => spawnSync(process.execPath, [BIN, 'sync', 'now'], { cwd: two.home, env: { ...two.env, PATH: [bin, two.env.PATH].join(delimiter), ...NO_SETTINGS, ...more }, encoding: 'utf8' });
	assert.equal(now(gitInFront('case "$*" in *"update-ref refs/kalfa/repaired"*) kill -9 "$PPID"; exit 1 ;; esac').env).signal, 'SIGKILL');
	const { status, stderr } = now({});
	assert.deepEqual([status, stderr, two.read(two.path('same'))], [0, '', recordText('Both texts')]);
	await one.synced();
	assert.deepEqual(one.state(), two.state());
});

test('a git that lives keeps its locks, however old they are, and is no block; when it ends in time the run goes on by itself', async (t) => {
	const { two } = await bothWrote();
	const [held, go] = [join(tempDir(), 'held'), join(tempDir(), 'go')];
	const { args, options } = commitThat(two, `: > "${held}"\nwhile [ ! -e "${go}" ]; do sleep 0.05; done`);
	const byHand = spawn(GIT, args, { ...options, stdio: 'ignore' });
	t.after(() => writeFileSync(go, ''));
	const end = new Promise((resolve) => byHand.once('close', resolve));
	await until('a git that holds its locks', () => existsSync(held));
	for (const age of [0, 10 * 60_000]) {
		for (const lock of LOCKS) utimesSync(inGit(two, lock), new Date(Date.now() - age), new Date(Date.now() - age));
		const { ms, document } = await run(two, ['--limit', '4']);
		assert.ok(ms < 5_500, `it took ${ms} ms`);
		assert.deepEqual([document.state, document.block], ['waiting', undefined]);
		assert.match(document.reason!, /another git command works in it/);
		assert.deepEqual(LOCKS.filter((lock) => existsSync(inGit(two, lock))), LOCKS);
	}
	const waits = run(two, ['--limit', '20']);
	setTimeout(() => writeFileSync(go, ''), 1_500);
	assert.equal(await end, 0, 'the commit by hand comes to its end');
	assert.equal((await waits).document.state, 'in-step');
	assert.ok(git(two.home, 'log', '--format=%s').split('\n').includes('by hand'));
});

/** The locks of a git that takes the ref of the machine `two` away in the small repository of the sync. */
const SENT_LOCKS = ['packed-refs.lock', 'refs/kalfa/machines/two.lock'];
const sentLocks = ({ home }: Machine): string[] => SENT_LOCKS.filter((lock) => existsSync(join(sentDir(home), lock)));

/** `two` has sent what it says of itself and has something new to send; the git stops in the small repository, where it holds its locks. */
async function sentAndStops(then: string) {
	const world = await bothWrote();
	const { two } = world;
	assert.equal((await run(two)).document.state, 'in-step');
	two.write({ [two.path('later')]: recordText('Written later') });
	const { options, env } = stopsThere(then);
	const inStep = () => assert.equal(git(sentDir(two.home), 'rev-parse', 'refs/kalfa/machines/two'), git(world.bare, 'rev-parse', 'refs/kalfa/machines/two'));
	return { ...world, inStep, args: [...options, 'update-ref', '-d', 'refs/kalfa/machines/two'], options: { cwd: sentDir(two.home), env } };
}

test('the next run goes on after a git that was killed with its locks in the small repository of the sync', async () => {
	const { two, inStep, args, options } = await sentAndStops('kill -9 "$PPID"');
	assert.equal(spawnSync(GIT, args, options).signal, 'SIGKILL');
	assert.deepEqual(sentLocks(two), SENT_LOCKS, 'the locks of the git that was killed');
	const { document } = await run(two, ['--limit', '20']);
	assert.deepEqual([document.state, document.block, document.reason, document.sent], ['in-step', undefined, undefined, 1]);
	assert.deepEqual(sentLocks(two), []);
	inStep();
});

test('a git that lives keeps its locks in the small repository of the sync, however old they are, and is no block; the run after its end goes on', async (t) => {
	const [held, go] = [join(tempDir(), 'held'), join(tempDir(), 'go')];
	const { two, inStep, args, options } = await sentAndStops(`: > "${held}"\nwhile [ ! -e "${go}" ]; do sleep 0.05; done\nexit 1`);
	const other = spawn(GIT, args, { ...options, stdio: 'ignore' });
	t.after(() => writeFileSync(go, ''));
	const end = new Promise((resolve) => other.once('close', resolve));
	await until('a git that holds its locks', () => existsSync(held));
	for (const lock of SENT_LOCKS) utimesSync(join(sentDir(two.home), lock), 0, 0);
	const { document } = await run(two, ['--limit', '20']);
	assert.deepEqual([document.state, document.block], ['waiting', undefined]);
	assert.match(document.reason!, /another git command works in it/);
	assert.deepEqual(sentLocks(two), SENT_LOCKS);
	writeFileSync(go, '');
	await end;
	assert.equal((await run(two, ['--limit', '20'])).document.state, 'in-step');
	inStep();
});

test('kalfa sync export goes on after one that was killed while it made its worktree', async () => {
	const { root, two } = await bothWrote();
	killedWorktree(two, exportDir(two.home));
	const file = join(root, 'home.bundle');
	await exportHome(two.env, file);
	assert.ok(existsSync(file));
	assert.deepEqual([exportDir(two.home), inGit(two, 'worktrees/export')].filter((path) => existsSync(path)), []);
});

for (const signal of ['SIGTERM', 'SIGINT'] as const) {
	test(`no git goes on after ${signal} to kalfa, also when the ssh below it does not listen`, async () => {
		const { root, one, mode } = await overSsh();
		mode('hangs');
		const { env, pids } = gitInFront('');
		const { child, ended } = start(one, ['--limit', '60'], { ...env, PATH: [env.PATH!.split(delimiter)[0], one.env.PATH].join(delimiter) });
		await until('an ssh that hangs', () => existsSync(join(root, 'pid')) && readFileSync(join(root, 'pid'), 'utf8').trim() !== '');
		const ssh = Number(readFileSync(join(root, 'pid'), 'utf8'));
		const at = Date.now();
		child.kill(signal);
		const { signal: by } = await ended;
		assert.equal(by, signal, 'it ends as a program that the signal ended');
		assert.ok(Date.now() - at < 2_000, 'before the one who asked ends it for good');
		const left = [ssh, ...pids()].filter(isAlive);
		for (const pid of left) process.kill(pid, 'SIGKILL');
		assert.deepEqual(left, []);
		mode('');
	});
}

test('a signal to the group of a run ends its slow local git too, and the next run goes on', async () => {
	const { two } = await bothWrote();
	const { env, pids } = gitInFront('case "$*" in *"merge --quiet"*) : > "$0.at"; exec sleep 60 ;; esac');
	const { child, ended } = start(two, ['--limit', '60'], env);
	await until('a git that is slow', () => existsSync(`${env.PATH!.split(delimiter)[0]}/git.at`));
	process.kill(-child.pid!, 'SIGTERM');
	assert.equal((await ended).signal, 'SIGTERM');
	await until('the end of each git', () => !pids().some(isAlive), 2_000);
	assert.equal((await run(two)).document.state, 'in-step');
});
