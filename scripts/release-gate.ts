// What has to hold before the pipeline makes a tag, and again before it publishes
// at one (.github/workflows/release.yml, docs/releases.md). Prints the tag, or
// each reason why nothing is released, and ends with 1.
//
// The release commit is the head of the merged pull request from release/<number>:
// GitHub keeps it there, while the branch goes at the merge.
import { readFileSync } from 'node:fs';
import { type GitHub, gh, RESULTS } from './release-github.ts';

export interface Start {
	repository: string;
	event: string;
	ref: string;
	commit: string;
	/** The version in package.json of that commit. */
	version: string;
}

interface Pull {
	merged_at: string | null;
	merge_commit_sha: string | null;
	base: { ref: string };
	head: { ref: string; sha: string; repo: { full_name: string } | null };
}

/** Why this start releases nothing; none when it may. */
export function refusals(github: GitHub, { repository, event, ref, commit, version }: Start): string[] {
	if (!/^\d+\.\d+\.\d+$/.test(version)) return ['the version in package.json is no number of a release'];
	const [tag, branch] = [`v${version}`, `release/${version}`];
	const atMain = event === 'push' && ref === 'refs/heads/main';
	const atTag = event === 'workflow_dispatch' && ref === `refs/tags/${tag}`;
	if (!atMain && !atTag) return [`a release starts at a merge into main and is published at its tag ${tag}, and this is ${event} at ${ref}`];

	const read = (path: string) => github.get(`repos/${repository}/${path}`);
	const found: string[] = [];
	if (atMain && read(`git/ref/tags/${tag}`)) found.push(`the number ${version} has a tag already`);
	if (atTag && read(`releases/tags/${tag}`)) found.push(`${tag} is published already`);

	const query = new URLSearchParams({ state: 'closed', base: 'main', head: `${repository.split('/')[0]}:${branch}`, per_page: '100' });
	const pulls = (read(`pulls?${query}`) ?? []) as Pull[];
	const release = pulls.find(({ merged_at, merge_commit_sha, base, head }) => merged_at && merge_commit_sha === commit && base.ref === 'main' && head.ref === branch && head.repo?.full_name === repository)?.head.sha;
	if (!release) return [...found, `${commit} is not the merge of a pull request from ${branch} into main`];

	const tree = (sha: string) => (read(`git/commits/${sha}`) as { tree: { sha: string } }).tree.sha;
	if (tree(commit) !== tree(release)) found.push(`main has other files than the release commit ${release}`);

	const statuses = (read(`commits/${release}/statuses?per_page=100`) ?? []) as { context: string; state: string }[];
	for (const result of RESULTS) {
		const state = statuses.find(({ context }) => context === result)?.state;
		if (state !== 'success') found.push(`${result} ${state ? `is ${state}` : 'has no result'} on the release commit ${release}`);
	}
	return found;
}

if (import.meta.main) {
	const { version } = JSON.parse(readFileSync('package.json', 'utf8')) as { version: string };
	const { GITHUB_REPOSITORY: repository = '', GITHUB_EVENT_NAME: event = '', GITHUB_REF: ref = '', GITHUB_SHA: commit = '' } = process.env;
	const found = refusals(gh, { repository, event, ref, commit, version });
	for (const refusal of found) console.error(`::error::${refusal}`);
	if (found.length > 0) process.exitCode = 1;
	else console.log(`v${version}`);
}
