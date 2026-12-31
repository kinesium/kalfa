// `kalfa planner task list` and `remove`: the Tasks of a repository, or of every
// project of this machine for a screen that shows them all, and the way to take
// one away that nobody meant.
import { rmSync } from 'node:fs';
import { join } from 'node:path';
import { KalfaError } from '../../../src/core/errors.ts';
import { filesBelow } from '../../../src/core/files-below.ts';
import type { HomeSyncOf } from '../../../src/core/home-sync.ts';
import { folderOfProject } from '../../../src/core/known-folders.ts';
import { allLayers, commitHome } from '../../../src/core/memory/home.ts';
import { allHomes } from '../../../src/core/memory/homes.ts';
import { oneLine } from '../../../src/core/one-line.ts';
import { movedFrom } from '../../../src/core/own-task.ts';
import { loadSettings } from '../../../src/core/settings.ts';
import { taskShortId } from '../../../src/core/short-id.ts';
import { missingBranches } from '../../../src/core/task-branches.ts';
import { LISTED_MAX, type TaskRecord } from '../../../src/core/task-record.ts';
import { changeStore, readRecord, scanRecords, scanRecordsOf, taskProject } from '../../../src/core/task-store.ts';
import { type Command, parseCommandArgs, UsageError } from '../../../src/cli/command.ts';
import type { Io } from '../../../src/cli/io.ts';
import { jsonOption, printJson } from '../../../src/cli/json.ts';
import { requireProject } from '../../../src/cli/project.ts';
import { taskJson } from '../json.ts';
import { freeNotesOf, tellNotes } from '../note-task.ts';
import { partsReader } from '../parts.ts';
import { sessionsByTask } from '../sessions.ts';

/** What to say of the Tasks whose branch is not here, with the unfinished code that another machine sent of it. */
async function missingWithCode(records: readonly TaskRecord[], root: string, env: NodeJS.ProcessEnv, homeSyncOf: HomeSyncOf | undefined): Promise<Map<string, string>> {
	const missing = missingBranches(records, root, env);
	const code = missing.size ? (await homeSyncOf?.(env, loadSettings(env)))?.view().code : undefined;
	return code ? missingBranches(records, root, env, code) : missing;
}

const isWanted = (open: boolean | undefined) => ({ header }: TaskRecord) => !open || header.status === 'open';

/** The Tasks of every project of this machine, each with its project and, where a session started in it, its folder. */
function everywhere(io: Io, open: boolean | undefined, json: boolean | undefined): void {
	const projects = allHomes(io.env).flatMap(allLayers).filter(({ name }) => name === 'project');
	const tasks = projects.flatMap((layer) => {
		const { records, problems } = scanRecordsOf(layer);
		for (const problem of problems) io.err(`kalfa: left out: ${problem}`);
		const folder = folderOfProject(io.env, layer.label);
		const sessions = folder ? sessionsByTask(folder, io.env) : undefined;
		const partsOf = json ? partsReader({ key: layer.label, root: folder, env: io.env, records }) : () => undefined;
		return records.filter(isWanted(open)).map((record) => ({ ...taskJson(record, layer.label, undefined, partsOf(record)), sessions: sessions?.get(record.id) ?? [], project: layer.label, ...(folder && { folder }) }));
	});
	if (json) printJson(io, { tasks });
	else if (!tasks.length) io.out('no Task Records');
	else for (const { project, id, status, goal } of tasks) io.out(`${project}  ${id}  ${status}  ${oneLine(goal, LISTED_MAX)}`);
}

export const listCommand = (homeSyncOf?: HomeSyncOf): Command => ({
	name: 'list',
	audience: 'person',
	summary: 'The Tasks of this repository, or of every project',
	usage: '[--open] [--all] [--json]',
	options: [
		['--open', 'only those that are open'],
		['--all', 'of every project of this machine that has some'],
	],
	async run(args, io) {
		const { values } = parseCommandArgs(args, { ...jsonOption, open: { type: 'boolean' }, all: { type: 'boolean' } });
		if (values.all) {
			everywhere(io, values.open, values.json);
			return 0;
		}
		const project = requireProject(io);
		const { records: found, problems } = scanRecords(project.root, io.env);
		const records = found.filter(isWanted(values.open));
		const key = taskProject(project.root, io.env);
		for (const problem of problems) io.err(`kalfa: left out: ${problem}`);
		if (values.json) {
			const sessions = sessionsByTask(project.root, io.env);
			const partsOf = partsReader({ key, root: project.root, env: io.env, records: found });
			printJson(io, { tasks: records.map((record) => ({ ...taskJson(record, key, movedFrom(record, project.root, io.env), partsOf(record)), sessions: sessions.get(record.id) ?? [] })) });
			return 0;
		}
		if (!records.length) io.out('no Task Records');
		const missing = await missingWithCode(records, project.root, io.env, homeSyncOf);
		for (const r of records) io.out(`${r.id}  ${taskShortId(key, r.id)}  ${r.header.status}  ${r.sections.length} Section(s)  ${missing.has(r.id) ? `[${missing.get(r.id)}]  ` : ''}${oneLine(r.header.goal, LISTED_MAX)}`);
		return 0;
	},
});

export const removeCommand: Command = {
	name: 'remove',
	old: [],
	audience: 'person',
	summary: 'Take a Task away that nobody meant',
	usage: '<id>',
	about: 'A Task that was worked on is closed, not removed. The history of the Memory home keeps what goes.',
	async run(args, io) {
		const [id, ...more] = parseCommandArgs(args, {}, true).positionals;
		if (!id || more.length) throw new UsageError('give the id of one Task (kalfa planner task list)');
		const project = requireProject(io);
		changeStore(project.root, io.env, ({ layer, checkpoints }) => {
			const record = readRecord(project.root, id, io.env);
			if (!record) throw new KalfaError(`no Task Record '${id}'`);
			const files = [record.path, ...filesBelow(join(checkpoints, id)).map((file) => join(checkpoints, id, file))];
			if (layer) commitHome(layer.home, { remove: files }, `task ${id}: removed (${layer.label})`);
			else for (const path of files) rmSync(path);
		});
		io.out(`Task ${id} removed`);
		tellNotes(io, freeNotesOf(id, taskProject(project.root, io.env), io.env), 'has no Task any more');
		return 0;
	},
};
