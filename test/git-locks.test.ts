// Which living git counts as one at work in a Memory home, with real processes:
// a machine can have many that live for days in other folders, and one of them
// must not keep a dead lock for ever.
import assert from 'node:assert/strict';
import { type ChildProcess, execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { type TestContext, test } from 'node:test';
import { gitWorksIn } from '../src/core/memory/git-locks.ts';
import { tempDir } from './helpers.ts';

/** A home and another repository in one folder. */
function places() {
	const root = tempDir();
	for (const name of ['home', 'other']) execFileSync('git', ['init', '-q', join(root, name)]);
	return { root, home: join(root, 'home'), other: join(root, 'other') };
}

/** A git that lives until the test ends, since nobody closes what it reads. */
async function living(t: TestContext, cwd: string, ...options: string[]): Promise<ChildProcess> {
	const child = spawn('git', [...options, 'cat-file', '--batch-check'], { cwd, stdio: ['pipe', 'pipe', 'ignore'] });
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
