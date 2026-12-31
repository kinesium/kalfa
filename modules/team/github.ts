// GitHub as the Module `team` uses it: the issues of one repository, read and
// written with the login of `gh`. A question that is asked again and again
// carries the mark of the last answer, and GitHub does not count one that has
// not changed since (https://docs.github.com/rest/using-the-rest-api/best-practices-for-using-the-rest-api).
import { execFileSync } from 'node:child_process';
import { KalfaError } from '../../src/core/errors.ts';

const API = 'https://api.github.com';
/** Another address of the API: that of the stand-in in the tests. */
const API_ENV = 'KALFA_GITHUB_API';
const TIMEOUT_MS = 20_000;

/** GitHub cannot be asked now, as without a network; the next try can go well. */
export class Unreachable extends KalfaError {}

/** An answer with its mark; without `body` nothing changed since the mark that was sent. */
export interface Marked<T> {
	mark: string | undefined;
	body?: T;
}

export interface GitHub {
	/** Who is logged in. */
	me(): Promise<string>;
	/** Asks `path`, only for what changed since `mark` where one is given. */
	look<T>(path: string, mark?: string): Promise<Marked<T>>;
	get<T>(path: string): Promise<T>;
	send<T>(method: 'POST' | 'PATCH' | 'PUT' | 'DELETE', path: string, body?: object): Promise<T>;
	query<T>(query: string, variables: object): Promise<T>;
}

/** The token of gh's login in `folder`: a machine can have another login for each folder. */
function tokenOf(folder: string, env: NodeJS.ProcessEnv): string {
	try {
		return execFileSync('gh', ['auth', 'token'], { cwd: folder, env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: TIMEOUT_MS }).trim();
	} catch (error) {
		const { code, stderr, message } = error as { code?: string; stderr?: string; message: string };
		if (code === 'ENOENT') throw new KalfaError('gh is not on PATH, by which kalfa reaches GitHub (https://cli.github.com)');
		throw new KalfaError(`gh has no login in ${folder}: ${(stderr?.trim() || message).split('\n', 1)[0]}`);
	}
}

interface Refusal {
	message?: string;
}

/** GitHub with the login that gh has in `folder`. */
export function gitHub(folder: string, env: NodeJS.ProcessEnv): GitHub {
	const api = env[API_ENV] || API;
	let token: string | undefined;
	let login: string | undefined;

	async function ask(method: string, path: string, { body, mark }: { body?: object; mark?: string } = {}): Promise<Response> {
		const call = () =>
			fetch(`${api}${path}`, {
				method,
				headers: {
					accept: 'application/vnd.github+json',
					authorization: `Bearer ${(token ??= tokenOf(folder, env))}`,
					'user-agent': 'kalfa',
					'x-github-api-version': '2022-11-28',
					...(mark && { 'if-none-match': mark }),
					...(body && { 'content-type': 'application/json' }),
				},
				...(body && { body: JSON.stringify(body) }),
				signal: AbortSignal.timeout(TIMEOUT_MS),
			});
		let answer: Response;
		try {
			answer = await call();
			// A login that was renewed has another token.
			if (answer.status === 401) {
				token = undefined;
				answer = await call();
			}
		} catch (error) {
			if (error instanceof KalfaError) throw error;
			throw new Unreachable(`GitHub does not answer: ${((error as Error).cause as Error | undefined)?.message ?? (error as Error).message}`);
		}
		if (answer.ok || answer.status === 304) return answer;
		const { message } = (await answer.json().catch(() => ({}))) as Refusal;
		const why = `GitHub ${method} ${path.split('?', 1)[0]}: ${answer.status}${message ? ` ${message}` : ''}`;
		const isLater = answer.status >= 500 || answer.status === 429 || answer.headers.get('x-ratelimit-remaining') === '0' || answer.headers.has('retry-after');
		throw isLater ? new Unreachable(why) : new KalfaError(why);
	}

	const read = async <T>(answer: Response): Promise<T> => (answer.status === 204 ? undefined : await answer.json()) as T;

	return {
		me: async () => (login ??= (await read<{ login: string }>(await ask('GET', '/user'))).login),
		async look<T>(path: string, mark?: string) {
			const answer = await ask('GET', path, { mark });
			if (answer.status === 304) return { mark };
			return { mark: answer.headers.get('etag') ?? undefined, body: await read<T>(answer) };
		},
		get: async (path) => read(await ask('GET', path)),
		send: async (method, path, body) => read(await ask(method, path, { body })),
		async query<T>(query: string, variables: object) {
			const { data, errors } = await read<{ data?: T; errors?: Refusal[] }>(await ask('POST', '/graphql', { body: { query, variables } }));
			if (errors?.length || !data) throw new KalfaError(`GitHub: ${errors?.[0]?.message ?? 'no answer'}`);
			return data;
		},
	};
}

export type GitHubOf = typeof gitHub;
