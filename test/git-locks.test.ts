// Which living git counts as one at work in a Memory home, with real processes:
// a machine can have many that live for days in other folders, and one of them
// must not keep a dead lock for ever.
import assert from 'node:assert/strict';
import { type ChildProcess, execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, mkdirSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { delimiter, join } from 'node:path';
import { type TestContext, test } from 'node:test';
import { freeLocks, gitWorksIn } from '../src/core/memory/git-locks.ts';
import { HomeBusy } from '../src/core/memory/home-lock.ts';
import { tempDir } from './helpers.ts';

/** A home and another repository in one folder. */
function places() {
	const root = tempDir();
	for (const name of ['home', 'other']) execFileSync('git', ['init', '-q', join(root, name)]);
	return { root, home: join(root, 'home'), other: join(root, 'other') };
}

/** A git that lives until the test ends, since nobody closes what it reads. */
const living = (t: TestContext, cwd: string, ...options: string[]): Promise<ChildProcess> => livingWith(t, cwd, {}, ...options);

async function livingWith(t: TestContext, cwd: string, env: NodeJS.ProcessEnv, ...options: string[]): Promise<ChildProcess> {
	const child = spawn('git', [...options, 'cat-file', '--batch-check'], { cwd, env: { ...process.env, ...env }, stdio: ['pipe', 'pipe', 'ignore'] });
	t.after(() => child.kill('SIGKILL'));
	child.stdin!.write('HEAD\n');
	await once(child.stdout!, 'data');
	return child;
}

test('a git in the home, below it or in the folder of the sync beside it works there; one in another folder does not', async (t) => {
	const { root, home, other } = places();
	await living(t, other);
	await living(t, other, '-c', 'core.alternateRefsCommand=git --git-dir="$1" for-each-ref');
	await living(t, root, '--git-dir=other/.git');
	await livingWith(t, root, { GIT_DIR: 'other/.git', OLDPWD: home, NOT_GIT_DIR: join(home, '.git') });
	assert.equal(gitWorksIn(home), false);
	const inside = await living(t, home);
	assert.equal(gitWorksIn(home), true);
	inside.kill('SIGKILL');
	await once(inside, 'close');
	assert.equal(gitWorksIn(home), false);
	mkdirSync(`${home}.sync`);
	await living(t, `${home}.sync`, `--git-dir=${other}/.git`);
	assert.equal(gitWorksIn(home), true);
});

test('a git in another folder that was sent to the home by its command line works there', async (t) => {
	for (const gitDir of [(home: string) => join(home, '.git'), () => 'home/.git']) {
		const { root, home } = places();
		const child = await living(t, root, `--git-dir=${gitDir(home)}`);
		assert.equal(gitWorksIn(home), true);
		child.kill('SIGKILL');
		await once(child, 'close');
		assert.equal(gitWorksIn(home), false);
	}
});

test('a git in another folder that was sent to the home by its environment alone works there', async (t) => {
	const { root, home } = places();
	symlinkSync(home, join(root, 'my home'));
	execFileSync('git', ['init', '-q', '--bare', join(`${home}.sync`, 'sent.git')]);
	for (const gitDir of [join(home, '.git'), 'home/.git', join(root, 'my home', '.git'), join(`${home}.sync`, 'sent.git')]) {
		const child = await livingWith(t, root, { GIT_DIR: gitDir, LAST: 'one two' });
		assert.equal(gitWorksIn(home), true, gitDir);
		child.kill('SIGKILL');
		await once(child, 'close');
		assert.equal(gitWorksIn(home), false, gitDir);
	}
});

test('a git that holds a lock in a home with letters outside ASCII in its path keeps it, whichever way it got there; that of a dead one goes', async (t) => {
	const root = tempDir();
	const home = join(root, 'hömé');
	execFileSync('git', ['init', '-q', '-b', 'main', home]);
	execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@localhost', 'commit', '-q', '--allow-empty', '-m', 'first'], { cwd: home });
	const lock = join(home, '.git', 'refs', 'heads', 'main.lock');
	const ways: { cwd: string; options?: string[]; env?: NodeJS.ProcessEnv }[] = [
		{ cwd: home },
		{ cwd: root, options: [`--git-dir=${join(home, '.git')}`] },
		{ cwd: root, options: ['--git-dir=hömé/.git'] },
		{ cwd: root, env: { GIT_DIR: join(home, '.git') } },
	];
	for (const { cwd, options = [], env = {} } of ways) {
		const way = JSON.stringify({ cwd, options, env });
		const child = spawn('git', [...options, 'update-ref', '--stdin'], { cwd, env: { ...process.env, ...env }, stdio: ['pipe', 'pipe', 'ignore'] });
		t.after(() => child.kill('SIGKILL'));
		child.stdin!.write('start\nupdate refs/heads/main HEAD\nprepare\n');
		while (!existsSync(lock)) await new Promise((done) => setTimeout(done, 5));
		utimesSync(lock, 0, 0);
		assert.equal(gitWorksIn(home), true, way);
		assert.throws(() => freeLocks(home, { waitMs: 300 }), HomeBusy, way);
		assert.equal(existsSync(lock), true, way);
		child.kill('SIGKILL');
		await once(child, 'close');
		assert.equal(gitWorksIn(home), false, way);
		freeLocks(home);
		assert.equal(existsSync(lock), false, way);
	}
});

test('a git that begins while the processes are looked at keeps its lock, also when the look takes longer than a lock needs to settle', async (t) => {
	const { root, home } = places();
	const [go, begun, ended, index, dead] = [join(root, 'go'), join(root, 'begun'), join(root, 'ended'), join(home, '.git', 'index.lock'), join(home, '.git', 'HEAD.lock')];
	writeFileSync(join(home, 'a'), 'by hand');
	execFileSync('git', ['add', 'a'], { cwd: home });
	writeFileSync(dead, '');
	utimesSync(dead, 0, 0);

	// The first look lists the processes, and a commit with an open editor begins before it ends.
	const ps = execFileSync('sh', ['-c', 'command -v ps'], { encoding: 'utf8' }).trim();
	const editor = `while [ ! -e '${go}' ]; do sleep 0.05; done; false`;
	const commit = `(cd '${home}' && GIT_EDITOR="${editor}" git -c user.name=t -c user.email=t@localhost commit -a; : > '${ended}') > /dev/null 2>&1 &`;
	mkdirSync(join(root, 'bin'));
	writeFileSync(join(root, 'bin', 'ps'), `#!/bin/sh\n'${ps}' "$@"\n[ -e '${begun}' ] && exit\n: > '${begun}'\n${commit}\nwhile [ ! -e '${index}' ]; do sleep 0.02; done\nsleep 1.2\n`, { mode: 0o755 });
	const path = process.env.PATH;
	t.after(async () => {
		process.env.PATH = path;
		writeFileSync(go, '');
		while (existsSync(begun) && !existsSync(ended)) await new Promise((done) => setTimeout(done, 20));
	});
	process.env.PATH = [join(root, 'bin'), path].join(delimiter);

	assert.throws(() => freeLocks(home, { all: true, waitMs: 3_000 }), HomeBusy);
	assert.deepEqual([existsSync(begun), existsSync(index)], [true, true]);
});
