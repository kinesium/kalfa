// What the scripts of a release share (docs/releases.md): GitHub, through the
// `gh` of the machine and its login, and the two results, each a commit status
// that belongs to the one commit it was written for.
import { spawnSync } from 'node:child_process';

export const REPOSITORY = 'kinesium/kalfa';
export const RESULTS = ['release/checks', 'release/review'] as const;
export type Result = (typeof RESULTS)[number];

export interface GitHub {
	/** What GitHub has at this path, or undefined where it has nothing. */
	get(path: string): unknown;
	post(path: string, body: unknown): unknown;
}

function api(args: readonly string[], input?: string): unknown {
	const { error, status, stdout, stderr } = spawnSync('gh', ['api', ...args], { encoding: 'utf8', input, maxBuffer: 64 * 1024 * 1024 });
	if (error) throw error;
	if (status === 0) return JSON.parse(stdout);
	if (input === undefined && stderr.includes('(HTTP 404)')) return undefined;
	throw new Error(`GitHub refused ${args.at(-1)}: ${stderr.trim()}`);
}

export const gh: GitHub = {
	get: (path) => api([path]),
	post: (path, body) => api(['--method', 'POST', '--input', '-', path], JSON.stringify(body)),
};

export function fullCommit(text = ''): string {
	if (!/^[0-9a-f]{40}$/.test(text)) throw new Error('the commit has to be its full id, 40 hexadecimal digits');
	return text;
}

const LONGEST = 140;
const PLAIN = /^[\p{L}\p{N}][\p{L}\p{N} .,:;()/#+%-]*$/u;

function plain(text: string): string {
	if (!PLAIN.test(text)) throw new Error('the text has to begin with a letter or a digit, and holds only letters, digits, spaces and . , : ; ( ) / # + % -');
	if (text.length > LONGEST) throw new Error(`the text has ${text.length} characters, and GitHub takes ${LONGEST}`);
	return text;
}

export function publicSentence(text = ''): string {
	if (/^urgent/i.test(text)) throw new Error('"urgent" stands for a result by hand: use --urgent "<reason>"');
	return plain(text);
}

export function urgentSentence(reason = ''): string {
	if (!/[\p{L}\p{N}]/u.test(reason)) throw new Error('an urgent result needs its reason');
	return plain(`urgent: ${reason}`);
}

interface CiRun {
	id: number;
	event: string;
	head_sha: string;
	run_number: number;
	status: string;
	conclusion: string | null;
}

function leftNothingOut(github: GitHub, { id }: CiRun): boolean {
	const { jobs } = github.get(`repos/${REPOSITORY}/actions/runs/${id}/jobs?per_page=100`) as { jobs: { name: string; conclusion: string | null }[] };
	const judging = jobs.filter(({ name }) => name !== 'changes');
	return judging.length > 0 && judging.every(({ conclusion }) => conclusion === 'success');
}

/** How the newest run of the CI for each event ended on this commit; green only when one of them ran every test group. */
export function linuxCi(github: GitHub, commit: string): 'none' | 'running' | 'green' | 'incomplete' | 'red' {
	const { workflow_runs: all } = github.get(`repos/${REPOSITORY}/actions/workflows/ci.yml/runs?head_sha=${commit}&per_page=100`) as { workflow_runs: CiRun[] };
	const ofCommit = all.filter(({ head_sha }) => head_sha === commit).toSorted((a, b) => a.run_number - b.run_number);
	const newest = [...new Map(ofCommit.map((run) => [run.event, run])).values()];
	if (newest.length === 0) return 'none';
	if (newest.some(({ status, conclusion }) => status === 'completed' && conclusion !== 'success')) return 'red';
	if (newest.some(({ status }) => status !== 'completed')) return 'running';
	return newest.some((run) => leftNothingOut(github, run)) ? 'green' : 'incomplete';
}

/** Writes the result for this commit, and says so. */
export function writeResult(github: GitHub, commit: string, result: Result, good: boolean, sentence: string): void {
	github.post(`repos/${REPOSITORY}/statuses/${fullCommit(commit)}`, { state: good ? 'success' : 'failure', context: result, description: sentence });
	console.log(`${result} is ${good ? 'good' : 'bad'} on ${commit}: ${sentence}`);
}

/** Runs a command of a release; one that throws has written no result, and ends with 2. */
export async function command(name: string, work: () => number | Promise<number>): Promise<void> {
	try {
		process.exitCode = await work();
	} catch (error) {
		console.error(`${name}: no result is written: ${(error as Error).message}`);
		process.exitCode = 2;
	}
}
