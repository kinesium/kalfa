// `kalfa planner task` and `kalfa planner section`: the agent writes the Task Record through
// these commands, so the record stays valid and the Core events are raised on
// every harness. The live part has its own (task-live.ts).
import { existsSync, readFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import type { Adapter } from '../../../src/adapters/adapter.ts';
import { localDay } from '../../../src/core/active-days.ts';
import { KalfaError } from '../../../src/core/errors.ts';
import { oneLine } from '../../../src/core/one-line.ts';
import { parsePlan } from '../../../src/core/plans.ts';
import { branchCommit, changedFiles, checkoutsByBranch, currentBranch, defaultBranch, headCommit } from '../../../src/core/git.ts';
import type { HomeSyncOf } from '../../../src/core/home-sync.ts';
import type { HostSession } from '../../../src/core/host-session.ts';
import { thisMachine } from '../../../src/core/machine-name.ts';
import { asInWork, guidedNowLines } from '../../../src/core/mode-in-work.ts';
import { freeNotes } from '../../../src/core/planner/note-free.ts';
import type { Registry } from '../../../src/core/registry.ts';
import { isConversation, ROLE_ENV } from '../../../src/core/session-env.ts';
import { markWork, movedFrom, openTaskOn, ownTaskId, takeOn } from '../../../src/core/own-task.ts';
import { loadProject, markFolder, type Project } from '../../../src/core/project.ts';
import { type After, afterOf, afterSection, type Earlier, earlierSection, earlierTasks, withWorkAt, type WorkAt } from '../../../src/core/task-after.ts';
import { branchFields, checkDoneWhen, checkEnd, closeParts, NOT_CHECKED_PART, notCheckedOf, type Parts, type Section, sectionParts, taskBranches, type TaskEnd, type TaskHeader, type TaskRecord, taskIdOf, verdictOf, withNextCards, type WorkPart } from '../../../src/core/task-record.ts';
import type { NameThreadSessions } from '../../../src/core/task-migration.ts';
import { findTask } from '../../../src/core/task-arrival.ts';
import { taskShortId } from '../../../src/core/short-id.ts';
import { changeRecord, liveOrArchivedRecord, readRecord, taskProject } from '../../../src/core/task-store.ts';
import { slugOf } from '../../../src/core/memory/record.ts';
import type { Live } from '../../../src/core/task-live.ts';
import { currentHarness } from '../../../src/cli/current-harness.ts';
import { nextCards } from '../next-cards.ts';
import { endNotes, resultOf, tellNotes, waitingNotes, workInNote } from '../note-task.ts';
import { briefOf, partsOf } from '../parts.ts';
import type { WorkKind } from '../../../src/core/work-kind.ts';
import { STOP_REASONS, type WorkMode } from '../../../src/core/work-mode.ts';
import { choiceOf, type Command, type CommandGroup, commandGroup, parseCommandArgs, type Run, UsageError } from '../../../src/cli/command.ts';
import type { Io } from '../../../src/cli/io.ts';
import { jsonOption, printJson } from '../../../src/cli/json.ts';
import { taskDetailJson } from '../json.ts';
import { requireProject } from '../../../src/cli/project.ts';
import { raise, report } from '../../../src/cli/raise.ts';
import { listCommand, removeCommand } from './task-list.ts';
import { liveCommands } from './task-live.ts';
import { migrateTasks } from './task-migrate.ts';

const taskOption = { task: { type: 'string' } } as const;

/** The Task named by --task, else the one this session works on: that of the checked-out branch, or the session's own where that has a name and no branch. */
export function taskId(project: Project, flag: string | undefined, env: NodeJS.ProcessEnv): string {
	if (flag) return taskIdOf(flag);
	const own = ownTaskId(project.root, env);
	if (own) return own;
	if (isConversation(env)) throw new KalfaError('a conversation has no Task of its own; name the Task with --task <id> (kalfa planner task list)');
	if (!env[ROLE_ENV]) throw new KalfaError('this session has no Task here; start one with: kalfa planner task start "<goal>" --done-when "<finish line>", or name one with --task <id> (kalfa planner task list --open)');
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

/** A card that the user moved to Ready as it was can start a Task with no finish line, and its owner writes that one first. */
const noFinishLine = (id: string): string => `Task ${id} came from a Note with no Done when, and it has none yet, so nothing says whether it is done; write it first, on the Task (kalfa planner task update --task ${id} --done-when "<finish line>") and on the Note (kalfa planner note change <id> --done-when "<finish line>"), then close again`;

const NOT_CHECKED_MISSING = `kalfa: this close has no **${NOT_CHECKED_PART}:** part, so the user does not learn what nobody checked; give it at the next one, with the word none where nothing is left`;

const ENDS = ['design', 'stopped'] as const;
const endOptions = { end: { type: 'string' }, page: { type: 'string' }, reason: { type: 'string' } } as const;

/** How an autonomous Task ended, by the options of its close; the page of a design must be there. */
function endOf(project: Project, values: { end?: string; page?: string; reason?: string }): TaskEnd | undefined {
	const is = choiceOf('end', values.end, ENDS);
	const reason = choiceOf('reason', values.reason, STOP_REASONS);
	if (values.page !== undefined && is !== 'design') throw new UsageError('--page is the page of a design: give it with --end design');
	if (reason && is !== 'stopped') throw new UsageError('--reason says why the Task stopped: give it with --end stopped');
	if (is === 'stopped') {
		if (!reason) throw new UsageError(`give --reason with --end stopped: ${STOP_REASONS.join(', ')}`);
		return { is, for: reason };
	}
	if (is !== 'design') return undefined;
	if (values.page === undefined) return { is };
	const page = relative(project.root, resolve(project.root, values.page));
	if (!page || page.startsWith('..') || !existsSync(join(project.root, page))) throw new KalfaError(`--page: no file '${values.page}' (give the path from the repository root)`);
	return { is, page };
}

/** What the work of an autonomous Task is at its close, by the first of its branches, for the Task that may go on from it; refused while a checkout of one of them has something that no commit has. */
function workToClose(root: string, header: TaskHeader, env: NodeJS.ProcessEnv): WorkAt | undefined {
	const branches = taskBranches(header);
	const [first] = branches;
	if (first === undefined) return undefined;
	const [current, checkouts] = [currentBranch(root), checkoutsByBranch(root)];
	for (const branch of branches) {
		const checkout = current === branch ? root : checkouts.get(branch);
		const changed = checkout ? changedFiles(checkout) : 0;
		if (changed) throw new KalfaError(`${checkout} has ${changed} ${changed === 1 ? 'file' : 'files'} with changes that are not committed, and what goes on from this Task starts from its commits: commit them on ${branch} or take them away, then close again`);
	}
	const commit = branchCommit(root, first);
	return commit === undefined ? undefined : { commit, machine: thisMachine(env) };
}

/** Runs `check`; what it refuses also says that the work is guided now, since the session can have closed as it was told before. */
function telling<T>(lines: readonly string[], check: () => T): T {
	try {
		return check();
	} catch (error) {
		if (!lines.length || !(error instanceof KalfaError)) throw error;
		throw new KalfaError([...lines, error.message].join('\n'));
	}
}

/** What a new Task starts with. */
export interface NewTask {
	goal: string;
	/** Left out only by a person, who can name it later. */
	doneWhen?: string;
	kind?: WorkKind;
	mode?: WorkMode;
	plan?: string;
	thread?: string;
	starter?: HostSession;
	/** The Task of its card that it goes on from, which its first Section names. */
	after?: After;
	/** The Task that its card had before, for a guided one, which its first Section names. */
	earlier?: Earlier;
	/** Makes it an orchestrator's; a worker that leads gets its list with its first part. */
	parts?: WorkPart[];
	/** It has a name of its own and no branch, since its session works in the main checkout, whose branch is not its own. */
	named?: boolean;
	/** Its branches, where they are not the one that is checked out. */
	branches?: readonly string[];
	live?: Live;
}

function refuseTaken(existing: TaskRecord | undefined, id: string): void {
	if (existing) throw new KalfaError(`Task '${id}' already exists (${existing.header.status}); name another with --task <id>`);
}

/** Writes a new open Task Record, on the checked-out branch unless it is `named` or has others, and returns its path; refused when the id exists. */
export function startTask(project: Project, id: string, task: NewTask, env: NodeJS.ProcessEnv): string {
	if (task.plan) requirePlan(project, task.plan);
	const now = new Date();
	const branches = task.branches ?? [currentBranch(project.root)].filter((branch) => branch !== undefined);
	const { after, earlier } = task;
	const origin = after || earlier ? { machine: thisMachine(env), ...headCommit(project.root) } : {};
	const started = changeRecord(project.root, id, env, 'start', (existing) => {
		refuseTaken(existing, id);
		return {
			id,
			header: { schema: 1, goal: task.goal, ...branchFields(task.named ? [] : branches), plan: task.plan, 'done-when': task.doneWhen, kind: task.kind, mode: task.mode, thread: task.thread, starter: task.starter, parts: task.parts, status: 'open', started: localDay(now), 'started-at': now.toISOString() },
			live: task.live,
			sections: [...(after ? [afterSection(after, now.toISOString(), origin)] : []), ...(earlier ? [earlierSection(earlier, now.toISOString(), origin)] : [])],
		};
	});
	return started.path;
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
			const { values, positionals } = parseCommandArgs(args, { ...taskOption, ...jsonOption, note: { type: 'string' }, plan: { type: 'string' }, 'done-when': { type: 'string' }, branch: { type: 'string', multiple: true }, 'no-branch': { type: 'boolean' } }, true);
			const given = positionals.join(' ').trim();
			if (!given && values.note === undefined) throw new UsageError('give the Task goal, or the Note that has it with --note <id>');
			if (values.branch && values['no-branch']) throw new UsageError('--branch and --no-branch cannot go together');
			const isAgent = currentHarness(io.env, adapters) !== undefined;
			const known = loadProject(io.cwd);
			const project = known ?? { root: io.cwd, file: undefined };
			const note = values.note === undefined ? undefined : workInNote(values.note, project, isAgent, io.env);
			const goal = given || note!.goal;
			const doneWhen = values['done-when']?.replace(/\s+/g, ' ').trim() || note?.doneWhen;
			if (!doneWhen && isAgent) throw new UsageError('give --done-when "<what is true when the Task is done>"; work found after it becomes an open record or a new Plan');
			const branches = values['no-branch'] ? [] : (values.branch ?? ownBranch(project.root));
			const there = values.task ? undefined : branches.map((branch) => openTaskOn(project.root, branch, io.env)).find((record) => record !== undefined);
			if (there) throw new KalfaError(`Task '${there.id}' is open on this branch already; go on with it, or name another with --task <id>`);
			const id = newTaskId(project, goal, values.task, branches, io.env);
			// Before a Note names it.
			if (values.plan) requirePlan(project, values.plan);
			refuseTaken(readRecord(project.root, id, io.env), id);
			const start = () => {
				// A folder outside git becomes a project with its first Task, so one that is refused leaves nothing there.
				if (!known) markFolder(io.cwd);
				return startTask(project, id, { goal, doneWhen, kind: note?.kind, plan: values.plan, branches, live: note?.live }, io.env);
			};
			const path = note ? note.becomes(id, start) : start();
			takeOn(io.env, project.root, id);
			if (values.json) printJson(io, { task: taskDetailJson(readRecord(project.root, id, io.env)!, taskProject(project.root, io.env)) });
			else io.out(`Task ${id} started${values.note === undefined ? '' : ` from Note ${values.note}`}: ${path}`);
			return 0;
		},
		async close(args, io) {
			// --wait made the Reset wait for the user until 2026-12-11; it still parses for sessions started before then.
			const { values } = parseCommandArgs(args, { ...taskOption, ...endOptions, 'next-card': { type: 'string', multiple: true }, wait: { type: 'boolean' } });
			const project = requireProject(io);
			const end = endOf(project, values);
			const found = await openRecord(project, taskId(project, values.task, io.env), io.env, homeSyncOf);
			const { id } = found;
			const key = taskProject(project.root, io.env);
			const { header } = asInWork(found, key, io.env);
			const { mode } = header;
			if (header.starter && !header['done-when']) throw new KalfaError(noFinishLine(id));
			const text = await io.stdin('optional');
			const check = (of: TaskHeader, close: Parts | undefined): void => {
				checkDoneWhen(of, close);
				checkEnd(of, close, end);
			};
			const given = telling(guidedNowLines(found, mode), () => {
				const close = text.trim() ? closeParts(text, project.file?.modules ?? [], header) : undefined;
				check(header, close);
				return close;
			});
			const cards = nextCards(values['next-card'] ?? [], project, io.env);
			const at = mode && workToClose(project.root, header, io.env);
			const close = withNextCards(at && given ? withWorkAt(given, at) : given, cards);
			// First, so that a close which is cut short here runs again: the Task is still open then.
			if (mode && afterOf(found)?.undoes && verdictOf({ ...found, close }) === 'holds') for (const note of freeNotes(id, key, io.env)) io.out(`Note ${note} has no Task any more: it is in the inbox, guided`);
			const now = new Date();
			const closed = changeRecord(project.root, id, io.env, 'close', (current) => {
				const { header: was, ...record } = requireOpen(current, id);
				const { mode: _, ...rest } = was;
				const as: TaskHeader = mode ? was : rest;
				check(as, close);
				return { ...record, header: { ...as, end, status: 'closed', closed: localDay(now), 'closed-at': now.toISOString() }, close };
			});
			const { path } = closed;
			io.out(`Task ${id} closed: ${path}`);
			if (cards.length) io.out(`Its next steps are the Notes ${cards.join(', ')}`);
			if (notCheckedOf(closed) === undefined) io.err(NOT_CHECKED_MISSING);
			markWork(io.env, project.root, id);
			report(await raise({ name: 'task.close', task: id, record: path }, project, io, adapters, registry), io);
			// Last, since the Task is closed whatever comes of its Notes.
			if (!currentHarness(io.env, adapters)) tellNotes(io, endNotes(closed, key, io.env), 'is done with it');
			else for (const note of waitingNotes(closed, key, io.env)) io.out(`Note ${note} stays open until the user says that it is done; on their word: kalfa planner note change ${note} --state done --result "${resultOf(id)}"`);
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
			const read = (id: string) => liveOrArchivedRecord(project.root, id, io.env);
			const id = taskId(project, values.task, io.env);
			const record = read(id) ?? (await namedRecord(project, id, io.env, homeSyncOf));
			if (values.json) {
				printJson(io, { task: taskDetailJson(record, taskProject(project.root, io.env), partsOf(record, project.root, io.env), movedFrom(record, project.root, io.env), earlierTasks(record, read)) });
				return 0;
			}
			io.out(isBrief ? briefOf(record, project.root, io.env) : `${record.path}\nShort id: ${taskShortId(taskProject(project.root, io.env), record.id)}\n\n${readFileSync(record.path, 'utf8').trimEnd()}`);
			return 0;
		},
		migrate: (args, io) => migrateTasks(nameThreads, args, io),
	} satisfies Record<string, Run>;

	return commandGroup({
		name: 'task',
		old: 'task',
		commands: [
			listCommand(homeSyncOf),
			{ name: 'show', audience: 'person', summary: 'One Task, with its Sections', usage: '[--brief | --json] [--task <id>]', options: [['--brief', 'what a session has to know to go on with it']], run: subcommands.show },
			{
				name: 'start',
				audience: 'agent',
				summary: 'Start a Task, on this branch or on none',
				usage: ['"<goal>" --done-when "<finish line>" [--branch <branch>... | --no-branch] [--plan <path>] [--task <id>] [--json]', '--note <id> ["<goal>"] [--done-when "<finish line>"] …'],
				options: [['--note', 'the work of a Note: the goal, the Done when, the kind and the text come from it, and the two are one piece of work from then on']],
				about: 'A Task has the branch that is checked out, when that is not the default one, or those that you name, or none: then its session holds it. It works in a folder outside git too.',
				run: subcommands.start,
			},
			...liveCommands(homeSyncOf),
			{ name: 'close', audience: 'agent', summary: 'Close a Task, with its result', usage: ['[--task <id>] [--next-card <note id>]...   (closing parts on stdin; **Done when:** holds — <proof> | not met — <why>; **Not checked:** <what nobody checked> | none)', '[--end design [--page <path>] | --end stopped --reason <reason>] [--task <id>]'], options: [['--next-card', "a next step that waits for the user's yes: a Note, also of another project, that has a goal, a Done when and a kind, and no Task"]], about: `Only an autonomous Task has an end that is not done, for one of these reasons: ${STOP_REASONS.join(', ')}. Its close also has **Decisions:**, one "- <decision> Alternative: <other>" each or none, and when it holds **See:** and **Undo:**.`, run: subcommands.close },
			{ name: 'reconciled', audience: 'agent', summary: 'Note that the Cleanup of a closed Task is done', usage: '[--task <id>]   (after the Cleanup of a closed Task)', run: subcommands.reconciled },
			removeCommand,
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
			// --wait made the Reset wait for the user until 2026-12-11; it still parses and changes nothing.
			const { values, positionals } = parseCommandArgs(args, { ...taskOption, switch: { type: 'boolean' }, 'go-on': { type: 'boolean' }, wait: { type: 'boolean' }, keep: { type: 'boolean' } }, true);
			const moves = values.switch || values['go-on'];
			if (values.keep && moves) throw new UsageError('--keep cannot go with --switch or --go-on');
			const title = positionals.join(' ').replace(/\s+/g, ' ').trim();
			if (!title) throw new UsageError('give the Section title');
			const project = requireProject(io);
			const found = await openRecord(project, taskId(project, values.task, io.env), io.env, homeSyncOf);
			const { id } = found;
			const parts = sectionParts(await io.stdin(), project.file?.modules ?? []);
			const section: Section = { title, closedAt: new Date().toISOString(), machine: thisMachine(io.env), ...headCommit(project.root), parts };
			const { path } = changeRecord(project.root, id, io.env, `section "${oneLine(title, TITLE_IN_HISTORY)}"`, (current) => {
				const record = requireOpen(current, id);
				return { ...record, sections: [...record.sections, section] };
			});
			io.out(`Section "${title}" recorded in ${path}`);
			if (!section.parts.has('Decisions')) io.err(NO_DECISIONS);
			for (const line of guidedNowLines(found, asInWork(found, taskProject(project.root, io.env), io.env).header.mode)) io.err(`kalfa: ${line}`);
			markWork(io.env, project.root, id);
			report(await raise({ name: 'section.close', task: id, record: path, section, ...(moves && { switch: true }) }, project, io, adapters, registry), io);
			return 0;
		},
	};
	return commandGroup({ name: 'section', old: 'section', commands: [close] });
}
