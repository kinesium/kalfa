// What the git of the sync takes from the environment of kalfa, and what not.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { after, beforeEach, test } from 'node:test';
import { gitRepo, tempDir } from '../../test/helpers.ts';
import { fromBundle, type Git, gitIn } from './git-run.ts';
import { gitUntil } from './limited-git.ts';

const before = process.env.GIT_ALLOW_PROTOCOL;
const allow = (protocols: string | undefined): void => {
	if (protocols === undefined) delete process.env.GIT_ALLOW_PROTOCOL;
	else process.env.GIT_ALLOW_PROTOCOL = protocols;
};
beforeEach(() => allow(undefined));
after(() => allow(before));

const withCommit = (): { dir: string; git: Git } => {
	const dir = gitRepo();
	const git = gitIn(dir);
	git.run(['commit', '--quiet', '--allow-empty', '-m', 'one']);
	return { dir, git };
};

test('no git of the sync reaches a remote under GIT_ALLOW_PROTOCOL=none', async () => {
	const { dir: remote } = withCommit();
	const { dir, git } = withCommit();
	const ask = ['ls-remote', remote];
	assert.ok(git.ok(ask));
	assert.equal((await gitUntil(dir, ask, {}, Number.POSITIVE_INFINITY)).code, 0);
	allow('none');
	assert.match(git.attempt(ask).said, /transport 'file' not allowed/);
	assert.match((await gitUntil(dir, ask, {}, Number.POSITIVE_INFINITY)).err, /transport 'file' not allowed/);
});

test('a bundle is a file of this machine, so it comes in under a ban on remotes', () => {
	const { git: from } = withCommit();
	const { git } = withCommit();
	const file = join(tempDir(), 'bundle');
	from.run(['bundle', 'create', '--quiet', file, 'HEAD']);
	allow('none');
	assert.deepEqual(fromBundle(git).attempt(['fetch', '--quiet', file, 'HEAD']), { ok: true, said: '' });
});
