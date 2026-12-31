// An errand as it stands on GitHub (ADR 0010): an issue of the team's
// repository, assigned to the person whose machine is asked. What a machine
// writes there comes from its owner's account, so it carries a mark, a comment of
// HTML that GitHub does not show; words without one are a person's. A label says
// where the errand stands, for the list on a phone.
import { z } from 'zod';
import type { GitHub } from './github.ts';

/** Nobody has taken it, an agent works on it, it waits for words of a person, or it has its answer. */
export const STATES = ['waiting', 'working', 'asks', 'answered'] as const;
export type State = (typeof STATES)[number];

/** The labels of the repository: those of the states, and that of the issue by which a machine says that it is open. */
export const MACHINE_LABEL = 'machine';
export const LABELS: readonly { name: State | typeof MACHINE_LABEL; color: string; description: string }[] = [
	{ name: 'waiting', color: 'c5cad3', description: 'No machine has taken it yet' },
	{ name: 'working', color: '4aa8ff', description: 'An agent works on it' },
	{ name: 'asks', color: 'ffb340', description: 'It waits for your words' },
	{ name: 'answered', color: '3ecf8e', description: 'It has its answer; close it, or write on' },
	{ name: MACHINE_LABEL, color: '8a7ff0', description: 'A machine that takes errands' },
];

/** What a machine says: that it took the errand, how far it is, a question, the answer, or anything else. */
const SAYS = ['taken', 'progress', 'question', 'answer', 'note'] as const;
export type Says = (typeof SAYS)[number];

/** The mark of a machine's comment, or of an errand that kalfa wrote: which project it is for. */
const markSchema = z.looseObject({ machine: z.string().optional(), says: z.enum(SAYS).optional().catch(undefined), project: z.string().optional() });
export type Mark = z.infer<typeof markSchema>;

const MARK = /\s*<!-- kalfa (\{[^\n]*\}) -->\s*$/;

/** A text without its mark, and the mark. */
export function unmarked(text: string): { text: string; mark?: Mark } {
	const plain = text.replaceAll('\r\n', '\n');
	const found = MARK.exec(plain);
	if (!found) return { text: plain.trim() };
	const rest = plain.slice(0, found.index).trim();
	try {
		return { text: rest, mark: markSchema.parse(JSON.parse(found[1]!)) };
	} catch {
		return { text: rest };
	}
}

export const marked = (text: string, mark: Mark): string => `${text.trim()}\n\n<!-- kalfa ${JSON.stringify(mark).replaceAll('-->', '--\\u003e')} -->`;

/** A comment. */
export interface Said {
	id: number;
	by: string;
	at: string;
	text: string;
	mark?: Mark;
	/** Somebody else changed the words after they were written. */
	isAltered: boolean;
}

export interface Errand {
	number: number;
	url: string;
	title: string;
	/** What was asked, below the title. */
	words: string;
	by: string;
	/** Whose machines are asked. */
	to: string[];
	isOpen: boolean;
	state: State;
	/** The project that kalfa wrote into it. */
	project?: string;
	isAltered: boolean;
	said: Said[];
}

const ERRAND = `query($owner: String!, $name: String!, $number: Int!) {
	repository(owner: $owner, name: $name) {
		issue(number: $number) {
			number url title body state lastEditedAt
			author { login }
			editor { login }
			assignees(first: 10) { nodes { login } }
			labels(first: 20) { nodes { name } }
			timelineItems(itemTypes: [RENAMED_TITLE_EVENT], last: 20) { nodes { ... on RenamedTitleEvent { actor { login } } } }
			comments(last: 100) { nodes { databaseId body createdAt lastEditedAt author { login } editor { login } } }
		}
	}
}`;

type Login = { login: string } | null;
interface Written {
	body: string;
	lastEditedAt: string | null;
	author: Login;
	editor: Login;
}
interface IssueAnswer {
	repository: {
		issue:
			| (Written & {
					number: number;
					url: string;
					title: string;
					state: 'OPEN' | 'CLOSED';
					assignees: { nodes: { login: string }[] };
					labels: { nodes: { name: string }[] };
					timelineItems: { nodes: { actor?: Login }[] };
					comments: { nodes: (Written & { databaseId: number; createdAt: string })[] };
			  })
			| null;
	} | null;
}

/** An account that is gone has no name. */
const nameOf = (login: Login | undefined): string => login?.login ?? '';
const isAltered = ({ lastEditedAt, author, editor }: Written): boolean => lastEditedAt !== null && nameOf(editor) !== nameOf(author);

export const stateOf = (labels: readonly string[]): State => STATES.findLast((state) => labels.includes(state)) ?? 'waiting';

/** Reads an errand with all that was said in it; none where the number is no issue. */
export async function readErrand(github: GitHub, repository: string, number: number): Promise<Errand | undefined> {
	const [owner, name] = repository.split('/');
	const { repository: found } = await github.query<IssueAnswer>(ERRAND, { owner, name, number });
	const issue = found?.issue;
	if (!issue) return undefined;
	const { text, mark } = unmarked(issue.body);
	const by = nameOf(issue.author);
	return {
		number,
		url: issue.url,
		title: issue.title.trim(),
		words: text,
		by,
		to: issue.assignees.nodes.map(({ login }) => login),
		isOpen: issue.state === 'OPEN',
		state: stateOf(issue.labels.nodes.map((label) => label.name)),
		...(mark?.project && { project: mark.project }),
		isAltered: isAltered(issue) || issue.timelineItems.nodes.some(({ actor }) => nameOf(actor) !== by),
		said: issue.comments.nodes.map((comment) => {
			const said = unmarked(comment.body);
			return { id: comment.databaseId, by: nameOf(comment.author), at: comment.createdAt, ...said, isAltered: isAltered(comment) };
		}),
	};
}

/** GitHub does not tell names apart by their case. */
export const isSamePerson = (one: string, other: string): boolean => one.toLowerCase() === other.toLowerCase();

/** Whether a comment counts as words for the agent: whoever gave the errand wrote it, or the owner of the machine, and nobody changed it. */
export const isForAgent = (said: Said, errand: Errand, owner: string): boolean => !said.mark?.machine && !said.isAltered && [errand.by, owner].some((name) => isSamePerson(name, said.by));

const pathOf = (repository: string, number: number, ...more: string[]) => ['/repos', repository, 'issues', number, ...more].join('/');

/** Writes a comment of the machine; returns its id. */
export async function tell(github: GitHub, repository: string, number: number, text: string, mark: Mark): Promise<number> {
	return (await github.send<{ id: number }>('POST', pathOf(repository, number, 'comments'), { body: marked(text, mark) })).id;
}

export const retell = (github: GitHub, repository: string, comment: number, text: string, mark: Mark): Promise<unknown> =>
	github.send('PATCH', `/repos/${repository}/issues/comments/${comment}`, { body: marked(text, mark) });

export const untell = (github: GitHub, repository: string, comment: number): Promise<unknown> => github.send('DELETE', `/repos/${repository}/issues/comments/${comment}`);

/** Puts the label of a state in the place of the one that is there; other labels stay. */
export async function putState(github: GitHub, repository: string, number: number, state: State): Promise<void> {
	const labels = await github.get<{ name: string }[]>(`${pathOf(repository, number, 'labels')}?per_page=100`);
	const names = labels.map((label) => label.name);
	const others = names.filter((name) => !STATES.some((each) => each === name));
	if (names.length === others.length + 1 && names.includes(state)) return;
	await github.send('PUT', pathOf(repository, number, 'labels'), { labels: [...others, state] });
}

/** The project that an errand is for, out of those that are open here: what kalfa wrote into it, or the name before the colon of its title, as in "casterm: the tabs flicker", or the only one there is. */
export function projectOf({ project, title }: Pick<Errand, 'project' | 'title'>, open: readonly string[]): string | undefined {
	if (project) return project;
	const named = /^([\w./-]+)\s*:/.exec(title)?.[1]?.toLowerCase();
	const matching = named ? open.filter((key) => key === named || key.endsWith(`/${named}`)) : [];
	return matching.length === 1 ? matching[0] : !named && open.length === 1 ? open[0] : undefined;
}
