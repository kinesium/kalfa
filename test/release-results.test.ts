// The two results of a release, and that each is written for the commit that was
// judged and for no other (scripts/release-checks.ts, scripts/release-review.ts).
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { delimiter, join } from 'node:path';
import { PassThrough } from 'node:stream';
import { test } from 'node:test';
import { checks } from '../scripts/release-checks.ts';
import { review } from '../scripts/release-review.ts';
import type { Terminal } from '../scripts/release-urgent.ts';
import { tempDir } from './helpers.ts';
import { OTHER, RELEASE, type Run, StandIn } from './release-stand-in.ts';

const awake = () => () => 0;
const asleepFor = (seconds: number) => () => () => seconds;

type Stream = PassThrough & { isTTY?: boolean };

function terminalWhere(answer: string, isTTY: { input?: boolean; output?: boolean } = { input: true, output: true }): Terminal & { shown(): string } {
	const input: Stream = new PassThrough();
	const output: Stream = new PassThrough();
	input.isTTY = isTTY.input;
	output.isTTY = isTTY.output;
	input.end(answer);
	return { input, output, shown: () => String(output.read() ?? '') };
}

const noTerminal = terminalWhere('', {});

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

type CiEnd = Pick<Run, 'status' | 'conclusion' | 'leftOut'> & Partial<Pick<Run, 'event'>>;

async function judged(ending: string, ...ci: CiEnd[]) {
	return judgedOnMac(awake, ending, ...ci);
}

async function judgedOnMac(keepAwake: () => () => number, ending: string, ...ci: CiEnd[]) {
	const { path, commit } = source(ending);
	const github = new StandIn();
	github.statuses = {};
	const runs = ci.map((run, index) => ({ event: 'push', head_sha: commit, run_number: index, ...run }));
	github.runs = runs;
	const code = await checks([commit], { github, source: path, pause: 0, looks: 2, keepAwake, terminal: noTerminal });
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

test('a CI that left a test group out makes no good result, unless another run on the commit left none out', async () => {
	const pull = { ...green, event: 'pull_request' };
	for (const leftOut of [['sync'], ['unit', 'sync', 'built']]) {
		const { path, commit } = source('process.exitCode = 2;');
		const github = new StandIn();
		github.statuses = {};
		github.runs = [{ ...pull, leftOut, head_sha: commit, run_number: 1 }];
		const around = { github, source: path, pause: 0, looks: 0, keepAwake: awake, terminal: noTerminal };
		await assert.rejects(checks([commit], around), /the Linux CI left tests out/, 'it is said before the checks on macOS run');
		assert.deepEqual(github.statuses, {});
		assert.equal((await judged(PASS, { ...pull, leftOut }, green)).state, 'success');
		assert.equal((await judged(PASS, { ...pull, leftOut }, red)).state, 'failure');
	}
	assert.equal((await judged(PASS, pull)).state, 'success');
});

test('a CI that ends during the checks on macOS and left a test group out writes no result', async () => {
	class EndsAfterTheFirstLook extends StandIn {
		override get(path: string): unknown {
			const answer = super.get(path);
			this.runs = this.runs.map((run) => ({ ...run, ...green }));
			return answer;
		}
	}
	const { path, commit } = source(PASS);
	const github = new EndsAfterTheFirstLook();
	github.statuses = {};
	github.runs = [{ ...running, event: 'pull_request', head_sha: commit, run_number: 1, leftOut: ['sync'] }];
	await assert.rejects(checks([commit], { github, source: path, pause: 0, looks: 2, keepAwake: awake, terminal: noTerminal }), /the Linux CI left tests out/);
	assert.deepEqual(github.statuses, {});
});

test('checks that did not run, or a commit that GitHub or the CI does not know, write no result', async () => {
	const { path, commit } = source('process.exitCode = 2;');
	const github = new StandIn();
	github.statuses = {};
	const around = { github, source: path, pause: 0, looks: 0, keepAwake: awake, terminal: noTerminal };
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
	const around = { github, source: path, pause: 0, looks: 0, terminal: noTerminal };
	await assert.rejects(checks([commit], { ...around, keepAwake: asleepFor(26 * 60) }), /the Mac slept for 26 min .* Run the checks again, with the lid open/);
	assert.deepEqual(github.statuses, {});
	assert.equal(await checks([commit], { ...around, keepAwake: asleepFor(0.001) }), 1, 'the clocks are not read at the same instant');
	assert.equal((await judgedOnMac(asleepFor(26 * 60), PASS, green)).state, 'success');
	assert.equal((await judgedOnMac(asleepFor(26 * 60), PASS, red)).state, 'failure', 'the Linux CI does not run on the Mac');
});

test('a review writes its verdict and its sentence for the commit that it names', async () => {
	const github = new StandIn();
	github.statuses = {};
	assert.equal(await review([RELEASE, 'good', 'All changes since v1.2.2 are read: no fault'], github, noTerminal), 0);
	assert.equal(await review([OTHER, 'bad', 'A sync can lose a record, see #12'], github, noTerminal), 0);
	assert.deepEqual(github.statuses, {
		[RELEASE]: [{ state: 'success', context: 'release/review', description: 'All changes since v1.2.2 are read: no fault' }],
		[OTHER]: [{ state: 'failure', context: 'release/review', description: 'A sync can lose a record, see #12' }],
	});
});

const urgentChecks = (github: StandIn, terminal: Terminal) => checks([RELEASE, '--urgent', 'no Mac is there and v1.2.2 loses records'], { github, source: '/nowhere', pause: 0, looks: 0, keepAwake: awake, terminal });
const urgentReview = (github: StandIn, terminal: Terminal) => review([RELEASE, '--urgent', 'v1.2.2 loses records'], github, terminal);

test('an urgent result is written after a person typed the number of the release', async () => {
	const github = new StandIn();
	github.statuses = {};
	assert.equal(await urgentChecks(github, terminalWhere('1.2.3\n')), 0);
	assert.equal(await urgentReview(github, terminalWhere(' 1.2.3 \r\n')), 0);
	assert.deepEqual(github.statuses[RELEASE], [
		{ state: 'success', context: 'release/review', description: 'urgent: v1.2.2 loses records' },
		{ state: 'success', context: 'release/checks', description: 'urgent: no Mac is there and v1.2.2 loses records' },
	]);
});

test('the person sees the commit, its number, and what is missing or bad on it now', async () => {
	const github = new StandIn();
	github.statuses = { [RELEASE]: [{ state: 'failure', context: 'release/review', description: 'A sync can\u001b[2K lose a record' }, { state: 'success', context: 'release/review' }] };
	github.runs = [{ event: 'push', head_sha: RELEASE, run_number: 1, ...red }];
	const terminal = terminalWhere('1.2.3\n');
	await urgentReview(github, terminal);
	const shown = terminal.shown();
	for (const part of [`kalfa 1.2.3, commit ${RELEASE}`, 'release/checks: no result\n', 'release/review: bad, A sync can[2K lose a record\n', 'Linux CI: red\n', 'release/review as good, with "urgent: v1.2.2 loses records"']) assert.ok(shown.includes(part), `${part} is not in ${shown}`);
});

test('an urgent result with another answer, or where nobody can answer, is not written', async () => {
	const github = new StandIn();
	github.statuses = {};
	for (const urgent of [urgentChecks, urgentReview]) {
		for (const answer of ['', '\n', 'y\n', 'yes\n', '1.2.2\n', 'v1.2.3\n', 'no\n1.2.3\n']) await assert.rejects(urgent(github, terminalWhere(answer)), /not 1\.2\.3: .* maintainer, who runs this command in their own terminal/, JSON.stringify(answer));
		for (const isTTY of [{}, { input: true }, { output: true }]) await assert.rejects(urgent(github, terminalWhere('1.2.3\n', isTTY)), /no terminal .* maintainer, who runs this command in their own terminal/, JSON.stringify(isTTY));
	}
	assert.deepEqual(github.statuses, {});
});

test('an urgent result needs a commit whose number is that of a release', async () => {
	const github = new StandIn();
	github.statuses = {};
	for (const versions of [{}, { [RELEASE]: undefined }, { [RELEASE]: '1.2.3-\u001b[31m' }]) {
		github.versions = versions;
		await assert.rejects(urgentReview(github, terminalWhere('1.2.3\n')), /package\.json/);
	}
	assert.deepEqual(github.statuses, {});
});

test('both commands in a shell without a terminal end with 2 and do not reach GitHub', () => {
	const programs = tempDir();
	const called = join(programs, 'called');
	writeFileSync(join(programs, 'gh'), `#!/bin/sh\ntouch '${called}'\nexit 1\n`);
	chmodSync(join(programs, 'gh'), 0o755);
	for (const script of ['release-checks', 'release-review']) {
		const { status, stderr } = spawnSync(process.execPath, [`scripts/${script}.ts`, RELEASE, '--urgent', 'Fine'], { encoding: 'utf8', input: '1.2.3\n', env: { ...process.env, PATH: `${programs}${delimiter}${process.env.PATH}` } });
		assert.equal(status, 2, stderr);
		assert.match(stderr, /no result is written: there is no terminal .* a maintainer, who runs this command in their own terminal/);
	}
	assert.equal(existsSync(called), false);
});

test('what is no full commit id, no verdict or no plain sentence writes nothing', async () => {
	const github = new StandIn();
	github.statuses = {};
	const around = { github, source: '/nowhere', pause: 0, looks: 0, keepAwake: awake, terminal: terminalWhere('1.2.3\n') };
	const ids = ['', 'main', 'aaaaaaaaaaaa', RELEASE.toUpperCase(), `${RELEASE}\n`, `${RELEASE}/../${OTHER}`, `--${RELEASE}`];
	for (const id of ids) {
		await assert.rejects(review([id, 'good', 'Fine'], github, noTerminal), /full id/, id);
		await assert.rejects(checks([id], around), /full id/, id);
		await assert.rejects(checks([id, '--urgent', 'Fine'], around), /full id/, id);
	}
	const texts = ['', ' ', '-x', '$(id)', '`id`', 'a; "b"', 'a\nb', '::error::a', '<b>', 'to @someone', 'a \\ b', 'a & b', '\u001b[31mred', 'x'.repeat(141), 'urgent: it is'];
	for (const text of texts) await assert.rejects(review([RELEASE, 'good', text], github, noTerminal), Error, JSON.stringify(text));
	for (const reason of ['', '  ', 'a\nb', '$(id)', 'x'.repeat(140)]) await assert.rejects(checks([RELEASE, '--urgent', reason], around), /reason|the text/, JSON.stringify(reason));
	for (const args of [[RELEASE], [RELEASE, 'fine', 'Fine'], [RELEASE, 'good', 'Fine', 'more']]) await assert.rejects(review(args, github, noTerminal), /usage/);
	await assert.rejects(checks([RELEASE, '--good'], around), /usage/);
	assert.deepEqual(github.statuses, {});
});
