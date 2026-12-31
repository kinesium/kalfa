// How a machine shows its team that it is open (ADR 0009): an issue with the
// label `machine` and its name, which the watcher writes again as something
// changes, and every ten minutes so that one that sleeps is known by its silence.
// GitHub tells nobody of a changed text.
import { z } from 'zod';
import { LABELS, MACHINE_LABEL, marked, unmarked } from './errand.ts';
import type { GitHub } from './github.ts';
import type { Terms } from './settings.ts';

export const SEEN_EVERY_MS = 10 * 60_000;

const signSchema = z.looseObject({
	machine: z.string(),
	of: z.string(),
	to: z.array(z.string()).default([]),
	projects: z.array(z.string()).default([]),
	'at-most': z.number().default(1),
	busy: z.number().default(0),
	seen: z.string(),
});
export type Sign = z.infer<typeof signSchema>;

interface Issue {
	number: number;
	title: string;
	body: string | null;
}

const machinesPath = (repository: string, more: string) => `/repos/${repository}/issues?labels=${MACHINE_LABEL}&per_page=100&${more}`;

/** The machines of the team that are open. */
export async function openMachines(github: GitHub, repository: string): Promise<Sign[]> {
	const issues = await github.get<Issue[]>(machinesPath(repository, 'state=open'));
	return issues.flatMap(({ body }) => {
		const sign = signSchema.safeParse(unmarked(body ?? '').mark);
		return sign.success ? [sign.data] : [];
	});
}

/** The issue of the machine `name`, also a closed one. */
async function issueOf(github: GitHub, repository: string, name: string): Promise<number | undefined> {
	const issues = await github.get<Issue[]>(machinesPath(repository, `state=all&creator=${await github.me()}`));
	return issues.find(({ title }) => title === name)?.number;
}

const wordsOf = (sign: Sign): string =>
	[
		`Open to ${[sign.of, ...sign.to].join(', ')}, for ${sign.projects.map((each) => `\`${each}\``).join(', ')}.`,
		sign.busy ? `${sign.busy} of ${sign['at-most']} errands at work.` : 'Nothing at work.',
		'',
		`An issue that is assigned to ${sign.of} starts an agent there. Begin its title with the name of the project, as in \`name: what to do\`.`,
	].join('\n');

/** What the machine showed last, so that nothing is written twice. */
export interface Shown {
	number?: number;
	words: string;
	at: number;
}

/** Shows that the machine is open and what is at work there; gives back what it showed. */
export async function showMachine(github: GitHub, repository: string, machine: string, open: Terms, busy: number, now: Date, shown?: Shown): Promise<Shown> {
	const sign: Sign = { machine, of: await github.me(), to: open.to, projects: open.projects, 'at-most': open['at-most'], busy, seen: now.toISOString() };
	const words = wordsOf(sign);
	if (shown?.words === words && now.getTime() - shown.at < SEEN_EVERY_MS) return shown;
	const issue = { title: machine, body: marked(words, sign), state: 'open' };
	const known = shown?.number ?? (await issueOf(github, repository, machine));
	const { number } = known === undefined ? await github.send<Issue>('POST', `/repos/${repository}/issues`, { ...issue, state: undefined, labels: [MACHINE_LABEL] }) : await github.send<Issue>('PATCH', `/repos/${repository}/issues/${known}`, issue);
	return { number, words, at: now.getTime() };
}

/** Takes the sign down. */
export async function hideMachine(github: GitHub, repository: string, machine: string): Promise<void> {
	const number = await issueOf(github, repository, machine);
	if (number !== undefined) await github.send('PATCH', `/repos/${repository}/issues/${number}`, { state: 'closed' });
}

/** Makes the labels of the repository that are not there yet. */
export async function makeLabels(github: GitHub, repository: string): Promise<void> {
	const there = (await github.get<{ name: string }[]>(`/repos/${repository}/labels?per_page=100`)).map(({ name }) => name.toLowerCase());
	for (const label of LABELS) if (!there.includes(label.name)) await github.send('POST', `/repos/${repository}/labels`, label);
}
