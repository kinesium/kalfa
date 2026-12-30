// Two machines for the tests of `kalfa agents continue`: each with its homes, a
// clone of one origin, and a session host whose sessions a test sets.
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { adapters } from '../../src/adapters/index.ts';
import { main } from '../../src/cli/main.ts';
import type { ContinuedJson, ContinueJson } from './json.ts';
import type { RefusalJson } from '../../src/cli/json.ts';
import type { TaskJson } from '../planner/json.ts';
import type { AgentHost, Doing, HostAgentSession } from '../../src/core/agent-host.ts';
import { registryPath } from '../../src/core/agents.ts';
import { KalfaError } from '../../src/core/errors.ts';
import { headCommit } from '../../src/core/git.ts';
import { sessionHere } from '../../src/core/host-session.ts';
import { writeLine } from '../../src/core/line-of-work.ts';
import type { TaskHeader, TaskRecord } from '../../src/core/task-record.ts';
import { readRecord } from '../../src/core/task-store.ts';
import { captureIo } from '../../test/helpers.ts';
import { fakeHost } from '../../test/request-fixtures.ts';
import { putRecord } from '../../test/task-fixtures.ts';
import { commit, git, stateOf, statusOf, write } from '../sync/bundle-fixtures.ts';
import { type Place as CodePlace, twoPlaces as twoClones } from '../sync/code-fixtures.ts';
import { THERE } from '../sync/kept-code.ts';
import { refusedRead } from '../sync/sync-fixtures.ts';
import type { ContinueDeps } from './continue-run.ts';
import { runContinue } from './continue.ts';

export const APP = 'github.com/o/app';

const REGISTRY = `schema: 1\nagents:\n  work:\n    store: ${APP}\n  infra:\n    store: github.com/o/infra\n`;

/** What a run of the command gave. */
export interface Answer {
	code: number;
	json: Record<string, unknown> & { tasks?: ContinueJson[]; problems?: string[]; refused?: RefusalJson } & Partial<ContinuedJson>;
	err: string;
	/** The checkouts whose code it sent after. */
	sends: string[];
}

export interface Place extends CodePlace {
	host: AgentHost;
	calls: string[][];
	sessions: HostAgentSession[];
	/** The folders that the host has in its Project list, by project key. */
	folders: Record<string, string>;
	/** `kalfa agents continue … --json`, from no session and no repository, as booster runs it. */
	continues(args?: string[], more?: Partial<ContinueDeps> & { host?: AgentHost | null }): Promise<Answer>;
	/** The list after a sync that takes in what the others sent. */
	lists(): Promise<ContinueJson[]>;
	/** A turn ended in this checkout: the memory and the code go out. */
	leaves(checkout?: string): Promise<void>;
	record(id: string): TaskRecord;
	/** `kalfa planner task list --json` there. */
	taskJson(id: string): Promise<TaskJson>;
	treeOf(name?: string): string;
}

/** `files`: what origin has beside the few files of every test. */
export async function twoPlaces(files: Record<string, string> = {}) {
	const world = await twoClones(files);
	const placeOf = (base: CodePlace): Place => {
		const { env, app } = base;
		const config = join(env.HOME!, '.config', 'kalfa', 'config.yaml');
		writeFileSync(config, readFileSync(config, 'utf8').replace('modules: [sync]', 'modules: [sync, agents]'));
		const folders: Record<string, string> = { [APP]: app };
		const { host, calls, sessions } = fakeHost([], folders);
		const outside = join(env.HOME!, 'somewhere');
		mkdirSync(outside, { recursive: true });
		return {
			...base, host, calls, sessions, folders,
			async continues(args = [], { host: other = host, ...more } = {}) {
				const io = captureIo(outside, env);
				const sends: string[] = [];
				const done = (code: number, err: string): Answer => {
					assert.ok(io.stdout.length <= 1, 'one document at most');
					return { code, json: JSON.parse(io.stdout[0] ?? '{}'), err, sends };
				};
				try {
					const code = await runContinue([...args, '--json'], io, adapters, () => other ?? undefined, { startSend: (checkout) => void sends.push(checkout), ...more });
					return done(code, io.stderr.join('\n'));
				} catch (error) {
					if (!(error instanceof KalfaError)) throw error;
					return done(1, error.message);
				}
			},
			async lists() {
				await base.synced({ ask: refusedRead });
				const { code, json } = await this.continues();
				assert.equal(code, 0);
				assert.deepEqual([json.schema, json.syncs, json.machine], [2, true, base.name]);
				return json.tasks!;
			},
			async leaves(checkout = app) {
				await base.synced({ ask: refusedRead });
				const { outcome, reason } = await base.turn(checkout, { hostOf: () => host });
				assert.ok(outcome === 'sent' || outcome === 'same', reason);
			},
			record: (id) => readRecord(app, id, env)!,
			async taskJson(id) {
				const io = captureIo(app, env);
				assert.equal(await main(['planner', 'task', 'list', '--json'], io), 0);
				return (JSON.parse(io.stdout.join('')).tasks as TaskJson[]).find((task) => task.id === id)!;
			},
			treeOf: (name = 'feat-x') => join(dirname(app), 'app.worktrees', name),
		};
	};
	const [one, two] = [placeOf(world.one), placeOf(world.two)];
	one.write({ [registryPath('').replace(/^\//, '')]: REGISTRY });
	await one.synced({ ask: refusedRead });
	await two.synced({ ask: refusedRead });
	return { ...world, one, two, place: (name: string) => placeOf(world.place(name)) };
}

/** A session of the host in a checkout, with its line of work where it has one. */
export function opens(place: Place, id: string, dir: string, { role = 'worker', doing = 'idle', task, agent = 'work' }: { role?: HostAgentSession['role']; doing?: Doing; task?: string; agent?: string } = {}): HostAgentSession {
	const session: HostAgentSession = { id, dir, agent, role, doing };
	place.sessions.push(session);
	if (task) writeLine(place.env, sessionHere('booster', id, place.env), { task, repo: dir });
	return session;
}

export function task(place: Place, id: string, header: Partial<TaskHeader> = {}, root = place.app): void {
	putRecord(root, { id, header: { schema: 1, goal: `The goal of ${id}`, 'done-when': 'it works', status: 'open', started: '2026-12-26', ...header }, sections: [] }, place.env);
}

/** A Section closed in the checkout, as kalfa planner section close writes it. */
export function section(place: Place, id: string, checkout: string, title: string, next: string): void {
	const record = readRecord(checkout, id, place.env)!;
	putRecord(checkout, { ...record, sections: [...record.sections, { title, closedAt: new Date().toISOString(), machine: place.name, ...headCommit(checkout), parts: new Map([['Done', title], ['Next', next]]) }] }, place.env);
}

/** A worker on `feat/x` that the main session m1 started, with a commit, edits in two files, one of them new, and a file that git does not know. */
export async function started(place: Place, header: Partial<TaskHeader> = {}): Promise<string> {
	const tree = place.worktree('feat/x');
	opens(place, `${place.name}-main`, place.app, { role: 'main' });
	task(place, 'feat-x', { branch: 'feat/x', kind: 'small', starter: { host: 'booster', id: `${place.name}-main`, machine: place.name }, ...header });
	opens(place, `${place.name}-worker`, tree, { task: 'feat-x' });
	commit(tree, { 'made.txt': 'made there\n' }, 'a commit there');
	write(tree, { 'a.txt': 'one\ntwo, edited\nthree\n', 'staged.txt': 'staged\n', 'mine.txt': 'not known\n' });
	git(tree, 'add', 'staged.txt');
	section(place, 'feat-x', tree, 'Half', 'the rest of X');
	await place.leaves(tree);
	return tree;
}

export const doing = (place: Place, id: string, now: Doing | undefined): void => void (place.sessions.find((session) => session.id === id)!.doing = now);

/** Everything that a refused step has to leave alone: the Task Records, the branches, the files of the checkouts, and the sessions. A fetch may move what git knows of origin, and a ref can keep what the other machine has. */
export function stand({ home, app, calls }: Place): unknown {
	const checkouts = git(app, 'worktree', 'list', '--porcelain').split('\n').filter((line) => line.startsWith('worktree ')).map((line) => line.slice('worktree '.length));
	return {
		records: git(home, 'ls-tree', '-r', 'HEAD', join('projects', APP, 'tasks')).split('\n'),
		branches: git(app, 'for-each-ref', '--format=%(refname) %(objectname)', 'refs/heads', 'refs/kalfa').split('\n').filter((line) => !line.startsWith(THERE)),
		checkouts: checkouts.map((path) => [path, statusOf(path), Object.entries(stateOf(path)).filter(([file]) => !/^\.git(?:\/|$)/.test(file))]),
		calls: structuredClone(calls),
	};
}
