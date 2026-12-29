// `kalfa planner task` and `kalfa planner section`: the agent writes the Task Record through
// these commands, so the record stays valid and the Core events are raised on
// every harness. The live part has its own (task-live.ts).
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Adapter } from '../../../src/adapters/adapter.ts';
import { localDay } from '../../../src/core/active-days.ts';
import { KalfaError } from '../../../src/core/errors.ts';
import { oneLine } from '../../../src/core/one-line.ts';
import { parsePlan } from '../../../src/core/plans.ts';
import { currentBranch, defaultBranch, headCommit } from '../../../src/core/git.ts';
import type { HomeSyncOf } from '../../../src/core/home-sync.ts';
import type { HostSession } from '../../../src/core/host-session.ts';
import { thisMachine } from '../../../src/core/machine-name.ts';
import type { Registry } from '../../../src/core/registry.ts';
import { isConversation, ROLE_ENV } from '../../../src/core/session-env.ts';
import { markWork, movedFrom, openTaskOn, ownTaskId } from '../../../src/core/own-task.ts';
import { loadProject, markFolder, type Project } from '../../../src/core/project.ts';
import { branchFields, checkDoneWhen, closeParts, LISTED_MAX, type Section, sectionParts, type TaskRecord, taskIdOf, type WorkPart } from '../../../src/core/task-record.ts';
import type { NameThreadSessions } from '../../../src/core/task-migration.ts';
import { loadSettings } from '../../../src/core/settings.ts';
import { findTask } from '../../../src/core/task-arrival.ts';
import { missingBranches } from '../../../src/core/task-branches.ts';
import { taskShortId } from '../../../src/core/short-id.ts';
import { changeRecord, readRecord, scanRecords, taskProject } from '../../../src/core/task-store.ts';
import { slugOf } from '../../../src/core/memory/record.ts';
import { currentHarness } from '../../../src/cli/current-harness.ts';
import { sessionsByTask } from '../sessions.ts';
import { handoffOf, partsOf } from '../parts.ts';
import type { WorkKind } from '../../../src/core/work-kind.ts';
import { type Command, type CommandGroup, commandGroup, parseCommandArgs, type Run, UsageError } from '../../../src/cli/command.ts';
import type { Io } from '../../../src/cli/io.ts';
import { jsonOption, printJson } from '../../../src/cli/json.ts';
import { taskDetailJson, taskJson } from '../json.ts';
import { requireProject } from '../../../src/cli/project.ts';
import { raise, report } from '../../../src/cli/raise.ts';
import { liveCommands } from './task-live.ts';
import { migrateTasks } from './task-migrate.ts';

const taskOption = { task: { type: 'string' } } as const;

/** The Task named by --task, else the one this session works on: that of the checked-out branch, or the session's own where that has a name and no branch. */
export function taskId(project: Project, flag: string | undefined, env: NodeJS.ProcessEnv): string {
	if (flag) return taskIdOf(flag);
	const own = ownTaskId(project.root, env);
	if (own) return own;
	if (isConversation(env)) throw new KalfaError('a conversation has no Task of its own; name the Task with --task <id> (kalfa planner task list)');
	if (!currentBranch(project.root)) throw new KalfaError('no branch is checked out; name the Task with --task <id>');
	throw new KalfaError(`this ${env[ROLE_ENV]} session has no Task in this repository; run the command in its main checkout, or name the Task with --task <id> (kalfa planner task list)`);
}

/** The record of the Task that a command names, also when only another machine had it until now. */
export async function namedRecord(project: Project, id: string, env: NodeJS.ProcessEnv, homeSyncOf: HomeSyncOf | undefined): Promise<TaskRecord> {
	const { record, missing } = await findTask(project.root, id, env, homeSyncOf);
	if (!record) throw new KalfaError(missing ?? noRecord(id));
	return record;
}

/** The same for a command that works on an open Task. */
export async function openRecord(project: Project, id: string, env: NodeJS.ProcessEnv, homeSyncOf: HomeSyncOf | undefined): Promise<TaskRecord> {
	const { record, missing } = await findTask(project.root, id, env, homeSyncOf);
	if (missing) throw new KalfaError(missing);
	return requireOpen(record, id);
}

const noRecord = (id: string): string => `no Task Record '${id}'`;

/** The record as it was read, when it is there and open. */
export function requireOpen(record: TaskRecord | undefined, id: string): TaskRecord {
	if (!record) throw new KalfaError(`${noRecord(id)}; start one with: kalfa planner task start "<goal>" --done-when "<finish line>"`);
	if (record.header.status !== 'open') throw new KalfaError(`Task '${id}' is closed`);
	return record;
}

/** A Task names its Plan by path from the repository root; the page must be a Plan. */
export function requirePlan(project: Project, path: string): void {
	const file = join(project.root, path);
	if (!existsSync(file)) throw new KalfaError(`--plan: no file '${path}' (give the path from the repository root)`);
	if (!parsePlan(readFileSync(file, 'utf8'), path)) throw new KalfaError(`--plan: '${path}' is not a Plan (no \`type: plan\` frontmatter)`);
}

/** What a new Task starts with. */
export interface NewTask {
	goal: string;
	/** Left out only by a person, who can name it later. */
	doneWhen?: string;
	kind?: WorkKind;
	plan?: string;
	thread?: string;
	starter?: HostSession;
	/** Makes it an orchestrator's. */
	parts?: WorkPart[];
	/** It has a name of its own and no branch, since its session works in the main checkout, whose branch is not its own. */
	named?: boolean;
	/** Its branches, where they are not the one that is checked out. */
	branches?: readonly string[];
}

/** Writes a new open Task Record, on the checked-out branch unless it is `named` or has others, and returns its path; refused when the id exists. */
export function startTask(project: Project, id: string, task: NewTask, env: NodeJS.ProcessEnv): string {
	if (task.plan) requirePlan(project, task.plan);
	const now = new Date();
	const branches = task.branches ?? [currentBranch(project.root)].filter((branch) => branch !== undefined);
	const started = changeRecord(project.root, id, env, 'start', (existing) => {
		if (existing) throw new KalfaError(`Task '${id}' already exists (${existing.header.status}); name another with --task <id>`);
		return {
			id,
			header: { schema: 1, goal: task.goal, ...branchFields(task.named ? [] : branches), plan: task.plan, 'done-when': task.doneWhen, kind: task.kind, thread: task.thread, starter: task.starter, parts: task.parts, status: 'open', started: localDay(now), 'started-at': now.toISOString() },
			sections: [],
		};
	});
	return started.path;
}

/** What to say of the Tasks whose branch is not here, with the unfinished code that another machine sent of it. */
async function missingWithCode(records: readonly TaskRecord[], root: string, env: NodeJS.ProcessEnv, homeSyncOf: HomeSyncOf | undefined): Promise<Map<string, string>> {
	const missing = missingBranches(records, root, env);
	const code = missing.size ? (await homeSyncOf?.(env, loadSettings(env)))?.view().code : undefined;
	return code ? missingBranches(records, root, env, code) : missing;
}

/** The branch that is checked out, when it is one of its own: a Task that starts on the default branch has none yet. */
function ownBranch(root: string): string[] {
	const branch = currentBranch(root);
	return branch && branch !== defaultBranch(root) ? [branch] : [];
}

/** The id of a new Task: the given one, else that of its first branch, else the words of its goal, with a number where one has them. */
function newTaskId(project: Project, goal: string, given: string | undefined, branches: readonly string[], env: NodeJS.ProcessEnv): string {
	if (given) return taskIdOf(given);
	const isFree = (id: string) => !readRecord(project.root, id, env);
	const byBranch = branches[0] && taskIdOf(branches[0]);
	if (byBranch && isFree(byBranch)) return byBranch;
	return uniqueId(isFree, slugOf(goal, 40));
}

function uniqueId(isFree: (id: string) => boolean, wanted: string): string {
	for (let n = 1; ; n++) {
		const id = n === 1 ? wanted : `${wanted}-${n}`;
		if (isFree(id)) return id;
	}
}

export function taskCommand(adapters: ReadonlyMap<string, Adapter>, registry: Registry, nameThreads: NameThreadSessions = () => [], homeSyncOf?: HomeSyncOf): CommandGroup {
	const subcommands = {
		async start(args, io) {
			const { values, positionals } = parseCommandArgs(args, { ...taskOption, plan: { type: 'string' }, 'done-when': { type: 'string' }, branch: { type: 'string', multiple: true }, 'no-branch': { type: 'boolean' } }, true);
			const goal = positionals.join(' ').trim();
			if (!goal) throw new UsageError('give the Task goal');
			if (values.branch && values['no-branch']) throw new UsageError('--branch and --no-branch cannot go together');
			const doneWhen = values['done-when']?.replace(/\s+/g, ' ').trim();
			if (!doneWhen && currentHarness(io.env, adapters)) throw new UsageError('give --done-when "<what is true when the Task is done>"; work found after it becomes an open record or a new Plan');
			// A folder outside git becomes a project with its first Task.
			const project = loadProject(io.cwd) ?? markFolder(io.cwd);
			const branches = values['no-branch'] ? [] : (values.branch ?? ownBranch(project.root));
			const there = values.task ? undefined : branches.map((branch) => openTaskOn(project.root, branch, io.env)).find((record) => record !== undefined);
			if (there) throw new KalfaError(`Task '${there.id}' is open on this branch already; go on with it, or name another with --task <id>`);
			const id = newTaskId(project, goal, values.task, branches, io.env);
			io.out(`Task ${id} started: ${startTask(project, id, { goal, doneWhen, plan: values.plan, branches }, io.env)}`);
			markWork(io.env, project.root, id);
			return 0;
		},
		async close(args, io) {
			// --wait made the Reset wait for the Operator until 2026-12-11; it still parses for sessions started before then.
			const { values } = parseCommandArgs(args, { ...taskOption, wait: { type: 'boolean' } });
			const project = requireProject(io);
			const { id } = await openRecord(project, taskId(project, values.task, io.env), io.env, homeSyncOf);
			const text = await io.stdin();
			const close = text.trim() ? closeParts(text, project.file?.modules ?? []) : undefined;
			const now = new Date();
			const { path } = changeRecord(project.root, id, io.env, 'close', (current) => {
				const record = requireOpen(current, id);
				checkDoneWhen(record.header, close);
				return { ...record, header: { ...record.header, status: 'closed', closed: localDay(now), 'closed-at': now.toISOString() }, close };
			});
			io.out(`Task ${id} closed: ${path}`);
			markWork(io.env, project.root, id);
			report(await raise({ name: 'task.close', task: id, record: path }, project, io, adapters, registry), io);
			return 0;
		},
		async reconciled(args, io) {
			const { values } = parseCommandArgs(args, taskOption);
			const project = requireProject(io);
			const { id } = await namedRecord(project, taskId(project, values.task, io.env), io.env, homeSyncOf);
			let before: string | undefined;
			const { path } = changeRecord(project.root, id, io.env, 'reconciled', (record) => {
				if (!record) throw new KalfaError(noRecord(id));
				if (record.header.status !== 'closed') throw new KalfaError(`Task '${id}' is open; close it with kalfa planner task close, then do its Cleanup`);
				before = record.header.reconciled;
				return before ? record : { ...record, header: { ...record.header, reconciled: localDay(new Date()) } };
			});
			io.out(before ? `Task ${id} was reconciled on ${before}` : `Task ${id} reconciled: ${path}`);
			return 0;
		},
		async show(args, io) {
			// --handoff was the name of the brief until ADR 0008; it still parses.
			const { values } = parseCommandArgs(args, { ...taskOption, ...jsonOption, brief: { type: 'boolean' }, handoff: { type: 'boolean' } });
			const isBrief = values.brief || values.handoff;
			if (isBrief && values.json) throw new UsageError('--brief is text; give --brief or --json');
			const project = requireProject(io);
			const record = await namedRecord(project, taskId(project, values.task, io.env), io.env, homeSyncOf);
			if (values.json) {
				printJson(io, { task: taskDetailJson(record, taskProject(project.root, io.env), partsOf(record, project.root, io.env), movedFrom(record, project.root, io.env)) });
				return 0;
			}
			io.out(isBrief ? handoffOf(record, project.root, io.env) : `${record.path}\nShort id: ${taskShortId(taskProject(project.root, io.env), record.id)}\n\n${readFileSync(record.path, 'utf8').trimEnd()}`);
			return 0;
		},
		async list(args, io) {
			const { values } = parseCommandArgs(args, jsonOption);
			const project = requireProject(io);
			const { records, problems } = scanRecords(project.root, io.env);
			const taskKey = taskProject(project.root, io.env);
			for (const problem of problems) io.err(`kalfa: left out: ${problem}`);
			if (values.json) {
				const sessions = sessionsByTask(project.root, io.env);
				printJson(io, { tasks: records.map((record) => ({ ...taskJson(record, taskKey, movedFrom(record, project.root, io.env)), sessions: sessions.get(record.id) ?? [] })) });
				return 0;
			}
			if (!records.length) io.out('no Task Records');
			const missing = await missingWithCode(records, project.root, io.env, homeSyncOf);
			for (const r of records) io.out(`${r.id}  ${taskShortId(taskKey, r.id)}  ${r.header.status}  ${r.sections.length} Section(s)  ${missing.has(r.id) ? `[${missing.get(r.id)}]  ` : ''}${oneLine(r.header.goal, LISTED_MAX)}`);
			return 0;
		},
		migrate: (args, io) => migrateTasks(nameThreads, args, io),
	} satisfies Record<string, Run>;

	return commandGroup({
		name: 'task',
		old: 'task',
		commands: [
			{ name: 'list', audience: 'person', summary: 'The Tasks of this repository', usage: '[--json]', run: subcommands.list },
			{ name: 'show', audience: 'person', summary: 'One Task, with its Sections', usage: '[--brief | --json] [--task <id>]', options: [['--brief', 'what a session has to know to go on with it']], run: subcommands.show },
			{
				name: 'start',
				audience: 'agent',
				summary: 'Start a Task, on this branch or on none',
				usage: '"<goal>" --done-when "<finish line>" [--branch <branch>... | --no-branch] [--plan <path>] [--task <id>]',
				about: 'A Task has the branch that is checked out, when that is not the default one, or those that you name, or none: then its session holds it. It works in a folder outside git too.',
				run: subcommands.start,
			},
			...liveCommands(homeSyncOf),
			{ name: 'close', audience: 'agent', summary: 'Close a Task, with its result', usage: '[--task <id>]   (closing parts on stdin; **Done when:** holds — <proof> | not met — <why>)', run: subcommands.close },
			{ name: 'reconciled', audience: 'agent', summary: 'Note that the Cleanup of a closed Task is done', usage: '[--task <id>]   (after the Cleanup of a closed Task)', run: subcommands.reconciled },
			{ name: 'migrate', audience: 'agent', summary: 'Move the Task Records into the Memory home', usage: '[--back] [--dry-run]   (the records that are still in .kalfa/ go to the Memory home, with a backup; --back takes them out again)', run: subcommands.migrate },
		],
	});
}

/** A Recap after days away tells why the work went this way from the Decisions; a Section without them leaves a gap. */
export const NO_DECISIONS = 'kalfa: this Section has no **Decisions:** part. If a choice was made (an option taken, a design kept, a step dropped), add it in the next Section; a Recap after days away reads the why from there.';

/** The characters of a Section's title in the home's history. */
const TITLE_IN_HISTORY = 80;

export function sectionCommand(adapters: ReadonlyMap<string, Adapter>, registry: Registry, homeSyncOf?: HomeSyncOf): CommandGroup {
	const close: Command = {
		name: 'close',
		audience: 'agent',
		summary: 'Record a closed Section in the Task Record',
		usage: '"<title>" [--task <id>] [--switch] <<\'EOF\'\n**Done:** …\n**Found:** …\n**Next:** …\nEOF\n   (--switch: the work moves on, so Auto mode resets the session when the turn ends, and it goes on by itself from the Next; --go-on: the older name of --switch)',
		async run(args, io) {
			// --keep was the opt-out before the Reset became opt-in (2026-12-04); it is the default now and still parses.
			// --go-on was the autonomous run's switch before every switch went on by itself (2026-12-10).
			// --wait made the Reset wait for the Operator until 2026-12-11; it still parses and changes nothing.
			const { values, positionals } = parseCommandArgs(args, { ...taskOption, switch: { type: 'boolean' }, 'go-on': { type: 'boolean' }, wait: { type: 'boolean' }, keep: { type: 'boolean' } }, true);
			const moves = values.switch || values['go-on'];
			if (values.keep && moves) throw new UsageError('--keep cannot go with --switch or --go-on');
			const title = positionals.join(' ').trim();
			if (!title) throw new UsageError('give the Section title');
			const project = requireProject(io);
			const { id } = await openRecord(project, taskId(project, values.task, io.env), io.env, homeSyncOf);
			const parts = sectionParts(await io.stdin(), project.file?.modules ?? []);
			const section: Section = { title, closedAt: new Date().toISOString(), machine: thisMachine(io.env), ...headCommit(project.root), parts };
			const { path } = changeRecord(project.root, id, io.env, `section "${oneLine(title, TITLE_IN_HISTORY)}"`, (current) => {
				const record = requireOpen(current, id);
				return { ...record, sections: [...record.sections, section] };
			});
			io.out(`Section "${title}" recorded in ${path}`);
			if (!section.parts.has('Decisions')) io.err(NO_DECISIONS);
			markWork(io.env, project.root, id);
			report(await raise({ name: 'section.close', task: id, record: path, section, ...(moves && { switch: true }) }, project, io, adapters, registry), io);
			return 0;
		},
	};
	return commandGroup({ name: 'section', old: 'section', commands: [close] });
}
