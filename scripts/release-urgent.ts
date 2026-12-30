import { createInterface } from 'node:readline';
import type { Readable, Writable } from 'node:stream';
import { type GitHub, linuxCi, REPOSITORY, type Result, RESULTS, urgentSentence, writeResult } from './release-github.ts';

export interface Terminal {
	input: Readable & { isTTY?: boolean };
	output: Writable & { isTTY?: boolean };
}

export const ownTerminal: Terminal = { input: process.stdin, output: process.stdout };

const BY_A_PERSON = 'an urgent result is for a maintainer, who runs this command in their own terminal';

function numberOf(github: GitHub, commit: string): string {
	const file = github.get(`repos/${REPOSITORY}/contents/package.json?ref=${commit}`) as { content: string } | undefined;
	if (!file) throw new Error(`GitHub has no package.json on ${commit}`);
	const { version } = JSON.parse(Buffer.from(file.content, 'base64').toString('utf8')) as { version?: unknown };
	if (typeof version !== 'string' || !/^\d+\.\d+\.\d+$/.test(version)) throw new Error('the version in package.json is no number of a release');
	return version;
}

function resultsNow(github: GitHub, commit: string): string[] {
	const statuses = (github.get(`repos/${REPOSITORY}/commits/${commit}/statuses?per_page=100`) ?? []) as { context: string; state: string; description?: string | null }[];
	return RESULTS.map((result) => {
		const newest = statuses.find(({ context }) => context === result);
		if (!newest) return `${result}: no result`;
		const sentence = (newest.description ?? '').replace(/\p{C}/gu, '');
		return `${result}: ${newest.state === 'success' ? 'good' : 'bad'}${sentence && `, ${sentence}`}`;
	});
}

function answerAt({ input, output }: Terminal, question: string): Promise<string> {
	const lines = createInterface({ input, output, prompt: question });
	return new Promise<string>((resolve) => {
		lines.once('line', resolve);
		lines.once('close', () => resolve(''));
		lines.prompt();
	}).finally(() => lines.close());
}

export async function writeUrgentResult(github: GitHub, terminal: Terminal, commit: string, result: Result, reason?: string): Promise<void> {
	const sentence = urgentSentence(reason);
	if (!terminal.input.isTTY || !terminal.output.isTTY) throw new Error(`there is no terminal to ask at: ${BY_A_PERSON}`);
	const number = numberOf(github, commit);
	const now = [...resultsNow(github, commit), `Linux CI: ${linuxCi(github, commit)}`];
	terminal.output.write(`kalfa ${number}, commit ${commit}, has now:\n${now.map((line) => `  ${line}\n`).join('')}This writes ${result} as good, with "${sentence}".\n`);
	const answer = await answerAt(terminal, 'Type the number of the release to write it: ');
	if (answer.trim() !== number) throw new Error(`the answer is not ${number}: ${BY_A_PERSON}`);
	writeResult(github, commit, result, true, sentence);
}
