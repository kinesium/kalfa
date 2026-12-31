// What an errand's agent is told, and what the people of the errand read of the
// machine. The words of a person are never typed into a session: the prompt
// names the errand, and the agent reads them with `kalfa team show`, which says
// whose they are.
import { oneLine } from '../../src/core/one-line.ts';
import type { Held } from './held.ts';

const TITLE_MAX = 160;

/** How an agent works on an errand; its first prompt says it, and each start of its context. */
export const howTo = ({ number, by }: Pick<Held, 'number' | 'by'>): string =>
	[
		`Nobody sits at this machine, so ask nothing on its screen. A question goes to ${by} with kalfa team question ${number} (the text on stdin); end your turn then, and the answer comes as your next prompt.`,
		`Say now and then how far you are with kalfa team tell ${number} "<one line>".`,
		`When it is done or cannot be done, give what came of it and its proof, such as the pull request, with kalfa team answer ${number} (the text on stdin), and close the Task.`,
		'Work in this worktree alone, and hand code over as a pull request.',
		`${by} reads what you write there, so it has nothing of other projects and no key.`,
	].join(' ');

type About = Pick<Held, 'number' | 'by' | 'title' | 'branch' | 'task'>;

/** The first prompt: one line, since a host may type it into the session. */
export const firstPrompt = (held: About): string =>
	`kalfa errand ${held.number}: ${held.by} asks this machine for work: "${oneLine(held.title, TITLE_MAX)}". It is yours, in this worktree on the branch ${held.branch}, as Task ${held.task}. Read first what they wrote: kalfa team show ${held.number}. ${howTo(held)}`;

/** The first prompt of a session that goes on where another one ended. */
export const nextPrompt = (held: About): string =>
	`kalfa errand ${held.number}: go on with the work for ${held.by}, "${oneLine(held.title, TITLE_MAX)}", in this worktree as Task ${held.task}. Its session before this one has ended, and they wrote more since: kalfa team show ${held.number}, and kalfa planner task show --brief --task ${held.task}. ${howTo(held)}`;

export const wordsPrompt = ({ number, by }: Pick<Held, 'number' | 'by'>): string => `kalfa errand ${number}: ${by} wrote more. Read it with kalfa team show ${number} --new, and go on.`;

export const silencePrompt = ({ number, by }: Pick<Held, 'number' | 'by'>): string =>
	`kalfa errand ${number}: your turn has ended, and ${by} has heard nothing from you. Ask with kalfa team question ${number}, or give what came of it with kalfa team answer ${number}, each with the text on stdin.`;

/** Whether kalfa typed the prompt into an errand's session. */
export const isErrandPrompt = (prompt: string): boolean => /^kalfa errand \d+: /.test(prompt);
