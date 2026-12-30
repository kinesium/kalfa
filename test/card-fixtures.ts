// A machine with a marked Note of an Agent whose repository is open to
// autonomous work, for the tests of the starts from it.
import assert from 'node:assert/strict';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { NoteJson, TaskDetailJson } from '../modules/planner/json.ts';
import type { AgentHost } from '../src/core/agent-host.ts';
import { registryPath } from '../src/core/agents.ts';
import { headCommit } from '../src/core/git.ts';
import { commitHome } from '../src/core/memory/home.ts';
import { memoryHome } from '../src/core/memory/homes.ts';
import type { TaskRecord } from '../src/core/task-record.ts';
import { liveOrArchivedRecord } from '../src/core/task-store.ts';
import { document, runNote } from './note-fixtures.ts';
import { agentEnv, cli, named, ownMachine, worker } from './request-fixtures.ts';
import { git, servedAs } from './space-fixtures.ts';

export const KEY = 'github.com/o/infra';
export const WORK = { goal: 'Make it\n dark', doneWhen: 'It is dark', kind: 'small' };
export const starter = named('i1');

/** The machine of Agent infra, whose repository is open to autonomous work, with the marked Note aa01 of it. */
export async function marked(fields: object = WORK) {
	const setup = ownMachine();
	servedAs(setup.repo, 'o/infra');
	const home = memoryHome(setup.base);
	const path = registryPath(home);
	const setRegistry = (change: (text: string) => string) => commitHome(home, { write: [{ path, text: change(readFileSync(path, 'utf8')) }] }, 'the registry');
	const apply = async (...changes: object[]): Promise<NoteJson[]> => {
		const { code, out, err } = await runNote(setup.infra, setup.base, ['apply', '--operator', '--json'], document(changes));
		assert.equal(code, 0, err);
		return JSON.parse(out).notes;
	};
	const get = async (id = 'aa01'): Promise<NoteJson> => JSON.parse((await runNote(setup.infra, setup.base, ['show', id, '--json'])).out).note;
	const set = async (change: object, id = 'aa01') => (await apply({ change: id, base: (await get(id)).version, set: change }))[0]!;
	await apply({ add: { id: 'aa01', key: KEY, title: 'Dark', ...fields } });
	setRegistry((text) => text.replace(`store: ${KEY}\n`, `store: ${KEY}\n    autonomous: true\n`));
	await set({ mode: 'autonomous' });
	const start = (args: string[], host: AgentHost = setup.host) => worker(setup.infra, setup.main, ['--note', 'aa01', ...args], host);
	const nothingStarted = async (before: NoteJson) => {
		assert.deepEqual(setup.calls, []);
		assert.equal(existsSync(join(setup.repo.dir, 'proj.worktrees')), false);
		assert.deepEqual(await get(), before);
	};
	return { ...setup, root: setup.repo.main, home, apply, get, set, setRegistry, start, nothingStarted };
}

export const DONE = '**Done:** It is dark.\n**Decisions:** none\n**Done when:** holds — the test ran\n**See:** Open it.\n**Undo:** Revert it.\n';
export const STOPPED = '**Done:** A half.\n**Decisions:** none\n**Done when:** not met — it needs a key. Which one? I recommend the free one: it is enough.\n';
export const DESIGNED = STOPPED.replace('it needs a key', 'the page is ready');
export const AS_STOPPED = ['--end', 'stopped', '--reason', 'secret'];
export const FIRST = ['--branch', 'feat/one'];
export const NEXT = ['--branch', 'feat/two'];

export const commitOf = (dir: string): string => headCommit(dir)!.commit;

/** The machine of the marked Note, with what a card does from one Task to the next. */
export async function card() {
	const setup = await marked();
	const { base, calls, host, repo, root, sessions, start } = setup;
	const at = (task: string) => join(repo.dir, 'proj.worktrees', task);
	const record = (id: string): TaskRecord => liveOrArchivedRecord(root, id, base)!;
	/** Commits a file in the checkout of the Task; `isMerged` has the origin take it into its default branch, as GitHub does with a pull request: kalfa's own guard refuses a push to that one here too. */
	const work = (task: string, isMerged = false): string => {
		writeFileSync(join(at(task), `${task}.txt`), task);
		git(at(task), 'add', `${task}.txt`);
		git(at(task), 'commit', '-q', '-m', task);
		if (isMerged) {
			git(at(task), 'push', '-q', 'origin', 'HEAD');
			git(repo.origin, 'update-ref', 'HEAD', commitOf(at(task)));
		}
		return commitOf(at(task));
	};
	const close = async (task: string, text: string, ...args: string[]) => {
		const dir = existsSync(at(task)) ? at(task) : root;
		return cli(host, dir, agentEnv(base, sessions.at(-1)!.id, 'worker'), ['task', 'close', '--task', task, ...args], text);
	};
	/** Starts the first Task, or the next one, and has it end; gives its commit. */
	const run = async (args: string[], text: string, ...end: string[]): Promise<string | undefined> => {
		const { error } = await start(args);
		assert.equal(error, undefined);
		const task = args[1]!.replace('/', '-');
		const commit = args[0] === '--branch' ? work(task, text === DONE) : undefined;
		const closed = await close(task, text, ...end);
		assert.equal(closed.error, undefined);
		calls.length = 0;
		return commit;
	};
	const show = async (task: string): Promise<TaskDetailJson> => JSON.parse((await cli(host, root, base, ['task', 'show', '--json', '--task', task])).out).task;
	const refused = async (args: string[]): Promise<string> => {
		const before = await setup.get();
		const { error } = await start(args);
		assert.deepEqual([calls, await setup.get()], [[], before], `${args.join(' ')}: nothing starts, and the Note is as it was`);
		return error ?? 'it was not refused';
	};
	const goOn = (text = 'A switch in place of the link.') => setup.set({ reply: { is: 'go-on', text } });
	const undo = (text?: string) => setup.set({ reply: { is: 'undo', text }, state: 'inbox' });
	return { ...setup, at, record, work, close, run, show, refused, goOn, undo };
}
