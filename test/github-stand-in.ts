// GitHub as the Module `team` sees it, on this machine: the issues of one
// repository, over the same requests. Each token is a person. As at GitHub, times
// are whole seconds, an answer has a mark by which the same question later finds
// nothing new, and labels that nobody made come to be as they are used.
import { createHash } from 'node:crypto';
import { createServer, type IncomingMessage, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';

export interface StandInComment {
	id: number;
	body: string;
	by: string;
	created: string;
	editedBy?: string;
}

export interface StandInIssue {
	number: number;
	title: string;
	body: string;
	by: string;
	to: string[];
	labels: string[];
	state: 'open' | 'closed';
	updated: string;
	editedBy?: string;
	renamedBy: string[];
	comments: StandInComment[];
}

/** An answer that is no JSON of its own: a refusal. */
class Refused extends Error {
	readonly status: number;
	constructor(status: number, message: string) {
		super(message);
		this.status = status;
	}
}

const REPOSITORY = /^\/repos\/([\w.-]+\/[\w.-]+)(\/.*)?$/;

export class GitHubStandIn {
	/** Its people by their tokens. */
	readonly people: Record<string, string>;
	readonly issues: StandInIssue[] = [];
	readonly labels: string[] = [];
	/** The repositories there are, and whether each is private. */
	readonly repositories = new Map<string, boolean>();
	/** Every request that changed something or found something new. */
	readonly counted: string[] = [];
	/** Whether it answers now. */
	isUp = true;
	#ids = 100;
	readonly #server: Server;

	constructor(people: Record<string, string>, repository?: string) {
		this.people = people;
		if (repository) this.repositories.set(repository, true);
		this.#server = createServer((request, response) => {
			void this.#answer(request).then(
				({ status, body, mark }) => {
					response.writeHead(status, { 'content-type': 'application/json', ...(mark && { etag: mark }) });
					response.end(body === undefined ? '' : JSON.stringify(body));
				},
				(error: Error) => {
					response.writeHead(error instanceof Refused ? error.status : 500, { 'content-type': 'application/json' });
					response.end(JSON.stringify({ message: error.message }));
				},
			);
		});
	}

	async start(port = 0): Promise<string> {
		await new Promise<void>((done) => this.#server.listen(port, '127.0.0.1', done));
		this.#server.unref();
		return `http://127.0.0.1:${(this.#server.address() as AddressInfo).port}`;
	}

	stop(): void {
		this.#server.closeAllConnections();
		this.#server.close();
	}

	issue(number: number): StandInIssue {
		const found = this.issues.find((issue) => issue.number === number);
		if (!found) throw new Refused(404, 'Not Found');
		return found;
	}

	/** An issue that a person writes on their phone. */
	write(by: string, title: string, { body = '', to = [] as string[], labels = [] as string[] } = {}): StandInIssue {
		const issue: StandInIssue = { number: this.issues.length + 1, title, body, by, to, labels, state: 'open', updated: '', renamedBy: [], comments: [] };
		this.issues.push(issue);
		return this.#touch(issue);
	}

	/** A comment that a person writes on their phone. */
	comment(by: string, number: number, body: string): StandInComment {
		const issue = this.issue(number);
		const comment = { id: this.#ids++, body, by, created: this.#now() };
		issue.comments.push(comment);
		this.#touch(issue);
		return comment;
	}

	/** Something about an issue changed. */
	#touch(issue: StandInIssue): StandInIssue {
		issue.updated = this.#now();
		return issue;
	}

	readonly #now = (): string => `${new Date().toISOString().slice(0, 19)}Z`;

	async #answer(request: IncomingMessage): Promise<{ status: number; body?: unknown; mark?: string }> {
		if (!this.isUp) throw new Refused(503, 'Service Unavailable');
		const me = this.people[/^Bearer (.*)$/.exec(request.headers.authorization ?? '')?.[1] ?? ''];
		if (!me) throw new Refused(401, 'Bad credentials');
		const chunks: Buffer[] = [];
		for await (const chunk of request) chunks.push(chunk as Buffer);
		const sent = chunks.length ? (JSON.parse(Buffer.concat(chunks).toString()) as Record<string, unknown>) : {};
		const url = new URL(request.url ?? '/', 'http://stand.in');
		const method = request.method ?? 'GET';
		const body = this.#ask(method, url, sent, me);
		if (method !== 'GET') {
			this.counted.push(`${method} ${url.pathname}`);
			return { status: body === undefined ? 204 : method === 'POST' && url.pathname !== '/graphql' ? 201 : 200, body };
		}
		const mark = `W/"${createHash('sha256').update(JSON.stringify(body)).digest('hex').slice(0, 16)}"`;
		if (request.headers['if-none-match'] === mark) return { status: 304, mark };
		this.counted.push(`GET ${url.pathname}`);
		return { status: 200, body, mark };
	}

	#ask(method: string, url: URL, sent: Record<string, unknown>, me: string): unknown {
		if (url.pathname === '/user') return { login: me };
		if (url.pathname === '/graphql') return { data: { repository: { issue: this.#whole((sent.variables as { number: number }).number) } } };
		const made = /^\/(?:orgs\/([\w.-]+)|user)\/repos$/.exec(url.pathname);
		if (made && method === 'POST') {
			this.repositories.set(`${made[1] ?? me}/${sent.name}`, sent.private === true);
			return { private: sent.private === true };
		}
		const [, repository, rest = ''] = REPOSITORY.exec(url.pathname) ?? [];
		const isPrivate = repository && this.repositories.get(repository);
		if (isPrivate === undefined || isPrivate === '') throw new Refused(404, 'Not Found');
		if (!rest) return { private: isPrivate };
		if (rest === '/labels') {
			if (method === 'POST') this.labels.push(sent.name as string);
			return method === 'POST' ? { name: sent.name } : this.labels.map((name) => ({ name }));
		}
		const comment = /^\/issues\/comments\/(\d+)$/.exec(rest);
		if (comment) return this.#comment(method, Number(comment[1]), sent, me);
		if (rest === '/issues') return method === 'POST' ? this.#make(sent, me) : this.#list(url.searchParams);
		const [, number, part] = /^\/issues\/(\d+)(?:\/(\w+))?$/.exec(rest) ?? [];
		if (!number) throw new Refused(404, 'Not Found');
		const issue = this.issue(Number(number));
		if (part === 'comments') return { id: this.comment(me, issue.number, sent.body as string).id };
		if (part === 'labels') {
			if (method === 'PUT') {
				issue.labels = sent.labels as string[];
				this.#touch(issue);
			}
			return issue.labels.map((name) => ({ name }));
		}
		if (method === 'PATCH') {
			if (sent.title !== undefined && sent.title !== issue.title) issue.renamedBy.push(me);
			if (sent.body !== undefined && sent.body !== issue.body) issue.editedBy = me;
			Object.assign(issue, Object.fromEntries(Object.entries(sent).filter(([key]) => ['title', 'body', 'state'].includes(key))));
			this.#touch(issue);
		}
		return this.#listed(issue);
	}

	#make(sent: Record<string, unknown>, me: string): unknown {
		const known = Object.values(this.people);
		const to = (sent.assignees as string[] | undefined) ?? [];
		if (to.some((name) => !known.includes(name))) throw new Refused(422, 'Validation Failed');
		return this.#listed(this.write(me, sent.title as string, { body: (sent.body as string | undefined) ?? '', to, labels: (sent.labels as string[] | undefined) ?? [] }));
	}

	#comment(method: string, id: number, sent: Record<string, unknown>, me: string): unknown {
		const issue = this.issues.find(({ comments }) => comments.some((each) => each.id === id));
		if (!issue) throw new Refused(404, 'Not Found');
		this.#touch(issue);
		if (method === 'DELETE') {
			issue.comments = issue.comments.filter((each) => each.id !== id);
			return undefined;
		}
		const comment = issue.comments.find((each) => each.id === id)!;
		Object.assign(comment, { body: sent.body, editedBy: me });
		return { id };
	}

	#list(query: URLSearchParams): unknown[] {
		const [assignee, creator, state = 'open', labels] = ['assignee', 'creator', 'state', 'labels'].map((name) => query.get(name) ?? undefined);
		return this.issues
			.filter((issue) => (state === 'all' || issue.state === state) && (!assignee || issue.to.includes(assignee)) && (!creator || issue.by === creator) && (!labels || issue.labels.includes(labels)))
			.toSorted((a, b) => b.updated.localeCompare(a.updated) || b.number - a.number)
			.slice(0, Number(query.get('per_page') ?? 30))
			.map((issue) => this.#listed(issue));
	}

	#listed({ number, title, body, by, to, labels, state, updated, comments }: StandInIssue): unknown {
		return { number, title, body, state, html_url: `https://github.com/team/issues/${number}`, updated_at: updated, user: { login: by }, assignees: to.map((login) => ({ login })), labels: labels.map((name) => ({ name })), comments: comments.length };
	}

	#whole(number: number): unknown {
		const issue = this.issues.find((each) => each.number === number);
		if (!issue) return null;
		const written = ({ by, editedBy }: { by: string; editedBy?: string }) => ({ author: { login: by }, editor: editedBy ? { login: editedBy } : null, lastEditedAt: editedBy ? issue.updated : null });
		return {
			...{ number, url: `https://github.com/team/issues/${number}`, title: issue.title, body: issue.body, state: issue.state.toUpperCase(), ...written(issue) },
			assignees: { nodes: issue.to.map((login) => ({ login })) },
			labels: { nodes: issue.labels.map((name) => ({ name })) },
			timelineItems: { nodes: issue.renamedBy.map((login) => ({ actor: { login } })) },
			comments: { nodes: issue.comments.map((comment) => ({ databaseId: comment.id, body: comment.body, createdAt: comment.created, ...written(comment) })) },
		};
	}
}
