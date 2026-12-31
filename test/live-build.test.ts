import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { claudeAdapter } from '../src/adapters/claude/adapter.ts';
import { defaultBranch } from '../src/core/git.ts';
import { ALLOW_LIVE_BUILD, buildVerdict, guardBuild, type LiveUse, liveUses } from '../src/core/live-build.ts';
import { tempDir, tempRepo } from './helpers.ts';

const adapters = [claudeAdapter];
const hookUse: LiveUse = { by: 'the claude hooks', file: '/k/dist/kalfa-hook' };

/** A HOME whose Claude settings run `program` as kalfa's hook, beside another tool's hook. */
function homeRunning(program: string): string {
	const home = tempDir();
	mkdirSync(join(home, '.claude'));
	const hooks = { SessionStart: [{ hooks: [{ type: 'command', command: '/other/tool.sh' }, { type: 'command', command: `${program} claude session.start` }] }] };
	writeFileSync(join(home, '.claude/settings.json'), JSON.stringify({ hooks }));
	return home;
}

/** A folder on PATH whose `kalfa` links to `target`. */
function binLinkingTo(target: string): string {
	const bin = tempDir();
	symlinkSync(target, join(bin, 'kalfa'));
	return bin;
}

function git(root: string, ...args: string[]): void {
	const env = { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' };
	execFileSync('git', ['-C', root, ...args], { env, stdio: 'ignore' });
}

/** A package with a dist/ in a git repository with one commit on `branch`. */
function packageRepo(branch = 'main'): string {
	const root = tempDir();
	mkdirSync(join(root, 'dist'));
	writeFileSync(join(root, 'dist/kalfa-hook'), '');
	writeFileSync(join(root, 'dist/kalfa.mjs'), '');
	git(root, 'init', '-q', '-b', branch);
	git(root, 'commit', '-q', '--allow-empty', '-m', 'first');
	return root;
}

/** Gives `root` an origin with `branches`, all at HEAD, whose default branch is `head`. */
function withOrigin(root: string, head: string, ...branches: string[]): void {
	for (const branch of branches) git(root, 'update-ref', `refs/remotes/origin/${branch}`, 'HEAD');
	git(root, 'symbolic-ref', 'refs/remotes/origin/HEAD', `refs/remotes/origin/${head}`);
}

/** The branches of `candidates` that the guard lets build into the live dist/ of `root`; each is checked out for it. */
function buildable(root: string, candidates: readonly string[]): string[] {
	const env = { HOME: homeRunning(join(root, 'dist/kalfa-hook')), PATH: '' };
	return candidates.filter((branch) => {
		git(root, 'switch', '-q', '-C', branch);
		return guardBuild(root, env, adapters).build;
	});
}

test('a build goes on when nothing runs the dist/ folder, or on the branch that goes live', () => {
	assert.deepEqual(buildVerdict([], 'feat/x', 'main', false), { build: true });
	assert.deepEqual(buildVerdict([hookUse], 'main', 'main', false), { build: true });
});

test('a build of another branch into a live dist/ is refused, with each live use, the branch, the worktree way and the override', () => {
	const pathUse = { by: 'kalfa on PATH (/bin/kalfa)', file: '/k/dist/kalfa.mjs' };
	const verdict = buildVerdict([hookUse, pathUse], 'feat/x', 'main', false);
	assert.equal(verdict.build, false);
	const reason = verdict.build ? '' : verdict.reason;
	assert.match(reason, /the claude hooks: \/k\/dist\/kalfa-hook/);
	assert.match(reason, /kalfa on PATH \(\/bin\/kalfa\): \/k\/dist\/kalfa\.mjs/);
	assert.match(reason, /the branch feat\/x, not main/);
	assert.match(reason, /git switch main && git pull --ff-only && npm ci && npm run build/);
	assert.match(reason, /git worktree add --detach/);
	assert.match(reason, new RegExp(`${ALLOW_LIVE_BUILD}=1`));
	const detached = buildVerdict([hookUse], undefined, 'main', false);
	assert.match(detached.build ? '' : detached.reason, /a detached HEAD, not main/);
});

test(`${ALLOW_LIVE_BUILD}=1 builds a branch into a live dist/ with a warning`, () => {
	const verdict = buildVerdict([hookUse], 'feat/x', 'main', true);
	assert.equal(verdict.build, true);
	assert.match(verdict.build ? (verdict.warning ?? '') : '', /makes the branch feat\/x the kalfa of every session; build main here again/);
});

test("the Claude hooks and kalfa on PATH are live uses of a dist/ folder, also through a symbolic link; another folder's are not", () => {
	const pkg = tempRepo({ 'dist/kalfa-hook': '', 'dist/kalfa.mjs': '' });
	const linked = join(tempDir(), 'pkg');
	symlinkSync(pkg, linked);
	const env = { HOME: homeRunning(join(linked, 'dist/kalfa-hook')), PATH: `/no/such/dir:${binLinkingTo(join(pkg, 'dist/kalfa.mjs'))}` };
	const bin = env.PATH.split(':')[1]!;
	assert.deepEqual(liveUses(join(pkg, 'dist'), env, adapters), [
		{ by: 'the claude hooks', file: join(linked, 'dist/kalfa-hook') },
		{ by: `kalfa on PATH (${join(bin, 'kalfa')})`, file: realpathSync(join(pkg, 'dist/kalfa.mjs')) },
	]);
	const other = tempRepo({ 'dist/kalfa-hook': '' });
	assert.deepEqual(liveUses(join(other, 'dist'), env, adapters), []);
	assert.deepEqual(liveUses(join(tempDir(), 'dist'), env, adapters), [], 'no dist/ folder: nothing runs it');
});

test('a settings file that is not JSON names no live use, and the build is not stopped by it', () => {
	const pkg = tempRepo({ 'dist/kalfa-hook': '' });
	const home = tempDir();
	mkdirSync(join(home, '.claude'));
	writeFileSync(join(home, '.claude/settings.json'), '{ not json');
	assert.deepEqual(liveUses(join(pkg, 'dist'), { HOME: home, PATH: '' }, adapters), []);
});

test('the guard reads the branch and the live uses of a real checkout', () => {
	const root = packageRepo();
	const env = { HOME: homeRunning(join(root, 'dist/kalfa-hook')), PATH: '' };
	assert.deepEqual(guardBuild(root, env, adapters), { build: true });
	git(root, 'switch', '-q', '-c', 'feat/x');
	assert.equal(guardBuild(root, env, adapters).build, false);
	assert.equal(guardBuild(root, { ...env, [ALLOW_LIVE_BUILD]: '1' }, adapters).build, true);
	assert.deepEqual(guardBuild(root, { HOME: tempDir(), PATH: '' }, adapters), { build: true }, 'a checkout nothing runs, such as CI or a scratch worktree');
});

test('a machine that runs kalfa from the folder of versions lets a checkout build any branch', () => {
	const versions = join(tempDir(), 'app');
	const release = join(versions, '1.0.0/dist');
	mkdirSync(release, { recursive: true });
	for (const file of ['kalfa', 'kalfa-hook']) writeFileSync(join(release, file), '', { mode: 0o755 });
	symlinkSync('1.0.0', join(versions, 'current'));
	const live = join(versions, 'current/dist');
	const env = { HOME: homeRunning(join(live, 'kalfa-hook')), PATH: binLinkingTo(join(live, 'kalfa')) };
	assert.equal(liveUses(live, env, adapters).length, 2);
	const root = packageRepo('develop');
	withOrigin(root, 'develop', 'develop', 'main');
	git(root, 'switch', '-q', '-c', 'feat/x');
	assert.deepEqual(guardBuild(root, env, adapters), { build: true });
});

test('where main holds the releases beside the default branch develop, main alone builds into a live dist/', () => {
	const root = packageRepo('develop');
	withOrigin(root, 'develop', 'develop', 'main', 'release/1.0.0');
	assert.deepEqual(buildable(root, ['main', 'develop', 'feat/x', 'release/1.0.0', 'master']), ['main']);
	git(root, 'switch', '-q', 'main');
	git(root, 'switch', '-q', '--detach');
	assert.equal(guardBuild(root, { HOME: homeRunning(join(root, 'dist/kalfa-hook')), PATH: '' }, adapters).build, false, 'a detached HEAD');
});

test('a repository with a single main branch builds that one alone into a live dist/', () => {
	const root = packageRepo('main');
	withOrigin(root, 'main', 'main', 'feat/x');
	assert.deepEqual(buildable(root, ['main', 'develop', 'feat/x']), ['main']);
});

test('a branch main that only this checkout has holds no releases: the default branch goes live', () => {
	const root = packageRepo('main');
	withOrigin(root, 'trunk', 'trunk');
	assert.deepEqual(buildable(root, ['main', 'trunk', 'feat/x']), ['trunk']);
});

test("the default branch is origin's HEAD, else main or master, whichever is there", () => {
	assert.equal(defaultBranch(packageRepo('master')), 'master');
	assert.equal(defaultBranch(packageRepo('main')), 'main');
	const root = packageRepo('main');
	git(root, 'update-ref', 'refs/remotes/origin/trunk', 'HEAD');
	git(root, 'symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/remotes/origin/trunk');
	assert.equal(defaultBranch(root), 'trunk');
});
