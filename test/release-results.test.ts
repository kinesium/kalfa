// The two results of a release, and that each is written for the commit that was
// judged and for no other (scripts/release-checks.ts, scripts/release-review.ts).
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { checks } from '../scripts/release-checks.ts';
import { review } from '../scripts/release-review.ts';
import { tempDir } from './helpers.ts';
import { OTHER, RELEASE, StandIn } from './release-stand-in.ts';

const awake = () => () => 0;
const asleepFor = (seconds: number) => () => () => seconds;

/** A repository whose newest commit has checks that end so, and an older one whose checks pass. */
function source(ending: string): { path: string; commit: string } {
	const path = tempDir();
	const git = (...args: string[]) => execFileSync('git', ['-C', path, '-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { encoding: 'utf8', stdio: 'pipe', env: { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null' } }).trim();
	const commit = (code: string) => {
		writeFileSync(join(path, 'scripts/macos-checks.ts'), code);
		git('add', '.');
		git('commit', '-qm', 'x', '--allow-empty');
	};
	mkdirSync(join(path, 'scripts'));
	git('init', '-q');
	commit('process.exitCode = 0;');
	commit(ending);
	writeFileSync(join(path, 'scripts/macos-checks.ts'), 'process.exitCode = 0; // not committed');
	return { path, commit: git('rev-parse', 'HEAD') };
}

async function judged(ending: string, ...ci: { status: string; conclusion: string | null; event?: string }[]) {
	return judgedOnMac(awake, ending, ...ci);
}

async function judgedOnMac(keepAwake: () => () => number, ending: string, ...ci: { status: string; conclusion: string | null; event?: string }[]) {
	const { path, commit } = source(ending);
	const github = new StandIn();
	github.statuses = {};
	const runs = ci.map((run, index) => ({ event: 'push', head_sha: commit, run_number: index, ...run }));
	github.runs = runs;
	const code = await checks([commit], { github, source: path, pause: 0, looks: 2, keepAwake });
	assert.deepEqual(Object.keys(github.statuses), [commit], 'a result on another commit');
	const [{ state, context, description } = assert.fail()] = github.statuses[commit]!;
	assert.equal(context, 'release/checks');
	return { code, state, description };
}

const green = { status: 'completed', conclusion: 'success' };
const red = { status: 'completed', conclusion: 'failure' };
const running = { status: 'in_progress', conclusion: null };
const PASS = 'process.exitCode = 0;';

test('the checks are good only when those of the commit passed and its CI is green', async () => {
	const good = { code: 0, state: 'success', description: 'Every check passed on macOS and in the Linux CI' };
	const bad = (description: string) => ({ code: 1, state: 'failure', description });
	assert.deepEqual(await judged(PASS, green), good);
	assert.deepEqual(await judged(PASS, red, green, { ...green, event: 'pull_request' }), good, 'the newest run of each event counts');
	assert.deepEqual(await judged('process.exitCode = 1;', green), bad('A check on macOS failed'));
	assert.deepEqual(await judged(PASS, red), bad('The Linux CI is not green'));
	assert.deepEqual(await judged(PASS, green, { ...red, event: 'pull_request' }), bad('The Linux CI is not green'));
	assert.deepEqual(await judged(PASS, running), bad('The Linux CI is not green'), 'a CI that does not end is not green');
});

test('checks that did not run, or a commit that GitHub or the CI does not know, write no result', async () => {
	const { path, commit } = source('process.exitCode = 2;');
	const github = new StandIn();
	github.statuses = {};
	const around = { github, source: path, pause: 0, looks: 0, keepAwake: awake };
	await assert.rejects(checks([commit], around), /the CI has not run/);
	await assert.rejects(checks([RELEASE], around), /git/, 'the source has no such commit');
	github.runs = [{ event: 'push', head_sha: commit, run_number: 1, ...green }];
	await assert.rejects(checks([commit], around), /did not run to their end \(2\)/);
	assert.deepEqual(github.statuses, {});
});

test('a failure in a run in which the Mac slept writes no result, and a pass stays good', async () => {
	const { path, commit } = source('process.exitCode = 1;');
	const github = new StandIn();
	github.statuses = {};
	github.runs = [{ event: 'push', head_sha: commit, run_number: 1, ...green }];
	const around = { github, source: path, pause: 0, looks: 0 };
	await assert.rejects(checks([commit], { ...around, keepAwake: asleepFor(26 * 60) }), /the Mac slept for 26 min .* Run the checks again, with the lid open/);
	assert.deepEqual(github.statuses, {});
	assert.equal(await checks([commit], { ...around, keepAwake: asleepFor(0.001) }), 1, 'the clocks are not read at the same instant');
	assert.equal((await judgedOnMac(asleepFor(26 * 60), PASS, green)).state, 'success');
	assert.equal((await judgedOnMac(asleepFor(26 * 60), PASS, red)).state, 'failure', 'the Linux CI does not run on the Mac');
});

test('a review writes its verdict and its sentence for the commit that it names', () => {
	const github = new StandIn();
	github.statuses = {};
	assert.equal(review([RELEASE, 'good', 'All changes since v1.2.2 are read: no fault'], github), 0);
	assert.equal(review([OTHER, 'bad', 'A sync can lose a record, see #12'], github), 0);
	assert.deepEqual(github.statuses, {
		[RELEASE]: [{ state: 'success', context: 'release/review', description: 'All changes since v1.2.2 are read: no fault' }],
		[OTHER]: [{ state: 'failure', context: 'release/review', description: 'A sync can lose a record, see #12' }],
	});
});

test('an urgent result is written by hand, with the word and the reason', async () => {
	const github = new StandIn();
	github.statuses = {};
	const around = { github, source: '/nowhere', pause: 0, looks: 0, keepAwake: awake };
	assert.equal(await checks([RELEASE, '--urgent', 'no Mac is there and v1.2.2 loses records'], around), 0);
	assert.equal(review([RELEASE, '--urgent', 'v1.2.2 loses records'], github), 0);
	assert.deepEqual(github.statuses[RELEASE], [
		{ state: 'success', context: 'release/review', description: 'urgent: v1.2.2 loses records' },
		{ state: 'success', context: 'release/checks', description: 'urgent: no Mac is there and v1.2.2 loses records' },
	]);
});

test('what is no full commit id, no verdict or no plain sentence writes nothing', async () => {
	const github = new StandIn();
	github.statuses = {};
	const around = { github, source: '/nowhere', pause: 0, looks: 0, keepAwake: awake };
	const ids = ['', 'main', 'aaaaaaaaaaaa', RELEASE.toUpperCase(), `${RELEASE}\n`, `${RELEASE}/../${OTHER}`, `--${RELEASE}`];
	for (const id of ids) {
		assert.throws(() => review([id, 'good', 'Fine'], github), /full id/, id);
		await assert.rejects(checks([id], around), /full id/, id);
		await assert.rejects(checks([id, '--urgent', 'Fine'], around), /full id/, id);
	}
	const texts = ['', ' ', '-x', '$(id)', '`id`', 'a; "b"', 'a\nb', '::error::a', '<b>', 'to @someone', 'a \\ b', 'a & b', '\u001b[31mred', 'x'.repeat(141), 'urgent: it is'];
	for (const text of texts) assert.throws(() => review([RELEASE, 'good', text], github), Error, JSON.stringify(text));
	for (const reason of ['', '  ', 'a\nb', '$(id)', 'x'.repeat(140)]) await assert.rejects(checks([RELEASE, '--urgent', reason], around), Error, JSON.stringify(reason));
	for (const args of [[RELEASE], [RELEASE, 'fine', 'Fine'], [RELEASE, 'good', 'Fine', 'more']]) assert.throws(() => review(args, github), /usage/);
	await assert.rejects(checks([RELEASE, '--good'], around), /usage/);
	assert.deepEqual(github.statuses, {});
});
