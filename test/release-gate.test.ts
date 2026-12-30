// What the pipeline of a release refuses before it makes a tag, and before it
// publishes at one (scripts/release-gate.ts, .github/workflows/release.yml).
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, readFileSync, writeFileSync } from 'node:fs';
import { delimiter, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { parse } from 'yaml';
import { refusals, type Start } from '../scripts/release-gate.ts';
import { tempDir } from './helpers.ts';
import { good, MERGE, OTHER, RELEASE, StandIn } from './release-stand-in.ts';

const atMain: Start = { repository: 'kinesium/kalfa', event: 'push', ref: 'refs/heads/main', commit: MERGE, version: '1.2.3' };
const atTag: Start = { ...atMain, event: 'workflow_dispatch', ref: 'refs/tags/v1.2.3' };

const gitHubWith = (change: (github: StandIn) => void): StandIn => {
	const github = new StandIn();
	change(github);
	return github;
};

test('a release with good results on its commit gets its tag, and is published at it', () => {
	assert.deepEqual(refusals(new StandIn(), atMain), []);
	assert.deepEqual(refusals(gitHubWith((github) => github.tags.add('v1.2.3')), atTag), []);
});

const REFUSED: [string, (github: StandIn) => void, RegExp[]][] = [
	['no results', (github) => (github.statuses = {}), [/^release\/checks has no result on the release commit a{40}$/, /^release\/review has no result/]],
	['a bad result after a good one', (github) => github.statuses[RELEASE]!.unshift({ state: 'failure', context: 'release/review' }), [/^release\/review is failure/]],
	['a result that is still open', (github) => github.statuses[RELEASE]!.unshift({ state: 'pending', context: 'release/checks' }), [/^release\/checks is pending/]],
	['results on another commit', (github) => (github.statuses = { [OTHER]: good(), [MERGE]: good() }), [/^release\/checks has no result/, /^release\/review has no result/]],
	['other files on main', (github) => (github.trees[MERGE] = 'other files'), [/^main has other files than the release commit a{40}$/]],
	['a pull request from another branch', (github) => (github.pulls[0]!.head.ref = 'fix/one'), [/is not the merge of a pull request from release\/1\.2\.3 into main$/]],
	['a pull request that another commit merged', (github) => (github.pulls[0]!.merge_commit_sha = OTHER), [/is not the merge/]],
	['a pull request that was closed and not merged', (github) => (github.pulls[0]!.merged_at = null), [/is not the merge/]],
	['a pull request of a fork', (github) => (github.pulls[0]!.head.repo.full_name = 'someone/kalfa'), [/is not the merge/]],
];

for (const [what, change, reasons] of REFUSED) {
	test(`refused at main and at the tag: ${what}`, () => {
		for (const start of [atMain, atTag]) {
			const found = refusals(gitHubWith(change), start);
			assert.equal(found.length, reasons.length, found.join('\n'));
			for (const [index, reason] of reasons.entries()) assert.match(found[index]!, reason);
		}
	});
}

test('refused: a number that has a tag, and at the tag a release that is out', () => {
	assert.deepEqual(refusals(gitHubWith((github) => github.tags.add('v1.2.3')), atMain), ['the number 1.2.3 has a tag already']);
	assert.deepEqual(refusals(gitHubWith((github) => github.published.add('v1.2.3')), atTag), ['v1.2.3 is published already']);
});

test('refused: every start but a merge into main and the tag of the number', () => {
	const starts: Partial<Start>[] = [
		{ event: 'push', ref: 'refs/tags/v1.2.3' },
		{ event: 'push', ref: 'refs/heads/develop' },
		{ event: 'workflow_dispatch', ref: 'refs/heads/main' },
		{ event: 'workflow_dispatch', ref: 'refs/heads/develop' },
		{ event: 'workflow_dispatch', ref: 'refs/tags/v1.2.4' },
	];
	for (const start of starts) assert.match(refusals(new StandIn(), { ...atMain, ...start }).join('\n'), /^a release starts at a merge into main/, JSON.stringify(start));
	for (const version of ['1.2', '1.2.3-beta.1', '1.2.3\n::set-output', '']) assert.match(refusals(new StandIn(), { ...atMain, version }).join('\n'), /^the version in package\.json is no number/);
});

test('the gate prints the tag alone, and a refusal ends it with 1 and prints none', () => {
	const bin = tempDir();
	const { version } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as { version: string };
	const answers = {
		[`git/ref/tags/v${version}`]: null,
		pulls: [{ merged_at: 'x', merge_commit_sha: MERGE, base: { ref: 'main' }, head: { ref: `release/${version}`, sha: RELEASE, repo: { full_name: 'kinesium/kalfa' } } }],
		[`git/commits/${MERGE}`]: { tree: { sha: 'files' } },
		[`git/commits/${RELEASE}`]: { tree: { sha: 'files' } },
		[`commits/${RELEASE}/statuses`]: good(),
	};
	const ghThatAnswers = (known: object) => {
		const program = `#!${process.execPath}
const path = process.argv.at(-1).replace('repos/kinesium/kalfa/', '').split('?')[0];
const answer = ${JSON.stringify(known)}[path];
if (!answer) { console.log('{}'); console.error('gh: Not Found (HTTP 404)'); process.exit(1); }
console.log(JSON.stringify(answer));
`;
		writeFileSync(join(bin, 'gh'), program);
		chmodSync(join(bin, 'gh'), 0o755);
	};
	const env = { PATH: `${bin}${delimiter}${process.env['PATH']}`, GITHUB_REPOSITORY: 'kinesium/kalfa', GITHUB_EVENT_NAME: 'push', GITHUB_REF: 'refs/heads/main', GITHUB_SHA: MERGE };
	const gate = () => spawnSync(process.execPath, ['scripts/release-gate.ts'], { cwd: fileURLToPath(new URL('..', import.meta.url)), encoding: 'utf8', env });

	ghThatAnswers(answers);
	assert.deepEqual([gate().stdout, gate().status], [`v${version}\n`, 0]);
	ghThatAnswers({ ...answers, [`commits/${RELEASE}/statuses`]: undefined });
	const refused = gate();
	assert.deepEqual([refused.stdout, refused.status], ['', 1]);
	assert.match(refused.stderr, /^::error::release\/checks has no result/m);
});

interface Job {
	needs?: string;
	if?: string;
	permissions?: Record<string, string>;
	steps: { uses?: string; run?: string }[];
}
const workflow = parse(readFileSync(new URL('../.github/workflows/release.yml', import.meta.url), 'utf8')) as { on: object; permissions: object; jobs: Record<string, Job> };

test('the job "tag" starts the publication only at a tag that is on the commit of main', () => {
	const bin = tempDir();
	const asked = join(bin, 'asked');
	/** Runs the job with a `gh` that takes the new tag or not, and says where the tag is after that. */
	const tagJob = (taken: boolean, at: string) => {
		writeFileSync(asked, '');
		writeFileSync(
			join(bin, 'gh'),
			`#!/bin/sh
echo "$*" >> "${asked}"
case "$*" in
*/git/refs*) ${taken ? 'exit 0' : 'echo "gh: Resource not accessible by integration (HTTP 403)" >&2; exit 1'} ;;
*/git/ref/tags/v1.2.3*) ${at ? `echo ${at}` : "echo '{}'; exit 1"} ;;
esac
`,
		);
		chmodSync(join(bin, 'gh'), 0o755);
		const env = { PATH: `${bin}${delimiter}${process.env['PATH']}`, GITHUB_REPOSITORY: 'kinesium/kalfa', GITHUB_SHA: MERGE, TAG: 'v1.2.3' };
		const { status } = spawnSync('bash', ['-e', '-c', workflow.jobs['tag']!.steps[0]!.run!], { env });
		return { status, started: readFileSync(asked, 'utf8').includes('workflow run release.yml --repo kinesium/kalfa --ref v1.2.3\n') };
	};
	assert.deepEqual(tagJob(true, MERGE), { status: 0, started: true });
	assert.deepEqual(tagJob(false, MERGE), { status: 0, started: true }, 'a repeated run');
	assert.deepEqual(tagJob(false, ''), { status: 1, started: false }, 'GitHub refuses the tag');
	assert.deepEqual(tagJob(false, OTHER), { status: 1, started: false }, 'the tag is on another commit');
});

test('the workflow starts only at main and by its own dispatch, and no job that can write runs code of the repository', () => {
	const { on, permissions, jobs } = workflow;
	assert.deepEqual(on, { push: { branches: ['main'] }, workflow_dispatch: null });
	assert.deepEqual(permissions, {});
	assert.deepEqual(
		Object.entries(jobs).map(([name, { needs, if: when }]) => [name, needs, when]),
		[
			['gate', undefined, undefined],
			['tag', 'gate', "github.ref == 'refs/heads/main'"],
			['package', 'gate', "startsWith(github.ref, 'refs/tags/')"],
			['publish', 'package', undefined],
		],
	);
	const writing = Object.entries(jobs).filter(([, job]) => Object.values(job.permissions ?? { all: 'write' }).includes('write'));
	assert.deepEqual(writing.map(([name]) => name), ['tag', 'publish']);
	for (const { uses = '', run = '' } of writing.flatMap(([, job]) => job.steps)) {
		assert.doesNotMatch(uses, /checkout|^\.\//);
		assert.doesNotMatch(run, /(?:^|[\s;|&(])(?:node|npm|npx|sh|bash)\s/m);
	}
});
