// `kalfa agents continue`: goes on here with the work of another machine (ADR
// 0004). Without a Task it lists what there is, from this machine alone, so it
// never waits for the remote; with one it goes on with it in one step
// (continue-run.ts). booster runs both, and the Operator's click there is the
// yes that `--here` stands for in kalfa agents worker.
import type { Adapter } from '../../src/adapters/adapter.ts';
import { parseCommandArgs, UsageError } from '../../src/cli/command.ts';
import type { Io } from '../../src/cli/io.ts';
import { type CodeThereJson, type ContinuedJson, type ContinueJson, jsonOption, printJson } from '../../src/cli/json.ts';
import { type Item, plural, printList, say } from '../../src/cli/output.ts';
import { refusedJson } from '../../src/cli/refusal.ts';
import type { HostOf } from '../../src/core/agent-host.ts';
import { sessionHere } from '../../src/core/host-session.ts';
import { oneLine } from '../../src/core/one-line.ts';
import { ago } from '../../src/core/recap.ts';
import { refreshEachHarness } from '../../src/core/rules/session.ts';
import { LISTED_MAX, nextLine, taskIdOf } from '../../src/core/task-record.ts';
import { lastWrite } from '../../src/core/task-store.ts';
import { startApart } from '../sync/apart.ts';
import { codeWords } from '../sync/code-words.ts';
import { heardWords, machineLine } from '../sync/machines.ts';
import { awayOf, type AwayWork, groundOf, readyFor, type View, viewOf } from './continue-look.ts';
import { type ContinueDeps, goOn } from './continue-run.ts';

/** What `read` gives, or the refusal that it ends with. */
function orRefused<T>(read: () => T): { value?: T; refused?: ContinueJson['refused'] } {
	try {
		return { value: read() };
	} catch (error) {
		const refused = refusedJson(error);
		if (!refused) throw error;
		return { refused };
	}
}

function itemJson(work: AwayWork, view: View): ContinueJson {
	const { record, project, role, partOf, code, from: { machine, said, inWork } } = work;
	const { header } = record;
	const ground = orRefused(() => groundOf(work, view)).value;
	const { refused } = orRefused(() => readyFor(work, view));
	const own = ground?.own;
	return {
		id: record.id,
		project,
		agent: view.agentOf(project)?.name,
		role,
		goal: header.goal,
		doneWhen: header['done-when'],
		kind: header.kind,
		branch: header.branch,
		next: nextLine(record),
		updated: lastWrite(record).toISOString(),
		folder: orRefused(() => view.folderOf(project)).value,
		partOf: partOf?.record.id,
		from: { machine, synced: said?.state?.synced, said: said?.at, inWork: said?.state?.sessions && !!inWork, session: inWork },
		code,
		session: own && ground && { ...sessionHere(ground.host.name, own.id, view.env), state: own.doing },
		refused,
	};
}

function codeText({ state, commits = 0, edits = false, untracked, why }: CodeThereJson): string {
	if (state === 'comes') return `${codeWords({ commits, edits: edits ? 'x' : undefined }) || 'the commits that origin has'}${untracked ? `; ${plural(untracked, 'file')} that git does not know ${untracked === 1 ? 'stays' : 'stay'} there` : ''}`;
	return state === 'none' ? 'nothing unfinished is known there' : `does not come: ${why}`;
}

/** A Task for the Operator: on which machine, what comes and what goes on with it. */
function itemOf(work: AwayWork, json: ContinueJson, now: Date): Item {
	const { machine, said, inWork } = work.from;
	return {
		state: json.refused ? 'blocked' : 'open',
		id: json.id,
		text: oneLine(json.goal, LISTED_MAX),
		more: [
			['on', `${machine}${said?.state ? `; ${heardWords(said, now)}; ${inWork ? `${inWork.host} session ${inWork.id} was in work on it` : 'no session was in work on it'}` : ''}`],
			...(json.code ? [['code', codeText(json.code)] as const] : []),
			...(json.next ? [['next', json.next] as const] : []),
			...(json.session ? [['here', `${json.session.host} session ${json.session.id} had it and goes on with it`] as const] : []),
			...(json.refused ? [['not now', json.refused.message] as const] : []),
		],
	};
}

function list(io: Io, asJson: boolean | undefined, hostOf: HostOf): number {
	const view = viewOf(io.env, hostOf);
	if (!view) {
		if (asJson) printJson(io, { syncs: false, tasks: [], problems: [] });
		else say(io, 'This machine does not sync, so it knows no work of another one. kalfa sync init shows how it starts');
		return 0;
	}
	const now = new Date();
	const away = view.work.flatMap((work) => awayOf(work, view) ?? []);
	const tasks = away.map((work) => itemJson(work, view));
	const problems = [...view.problems, ...view.machines.others.filter(({ state }) => !state).map((machine) => machineLine(machine, { now }))];
	if (asJson) {
		printJson(io, { syncs: true, machine: view.machines.here, tasks, problems });
		return 0;
	}
	printList(io, { title: ['Work of other machines', plural(tasks.length, 'open Task')], groups: [{ items: away.map((work, i) => itemOf(work, tasks[i]!, now)) }], after: tasks.length ? ['To go on with one here: kalfa agents continue <task>'] : [] });
	for (const problem of problems) io.err(`kalfa agents continue: ${problem}`);
	return 0;
}

function sayDone(io: Io, { task, from, how, session, dir, branch, notes }: ContinuedJson): void {
	const who = `${session.host} session ${session.id}`;
	const where = `in ${dir}${branch ? ` on branch ${branch}` : ''}`;
	const line = { started: `Task ${task}, which ${from} had, goes on here: started ${who} ${where}`, 'went-on': `Task ${task}, which ${from} had, goes on here again: ${who} has it, ${where}`, here: `Task ${task} goes on here already: ${who} has it, ${where}` }[how];
	say(io, line, ...notes.map((note) => `note: ${note}`));
}

const depsOf = (io: Io, adapters: ReadonlyMap<string, Adapter>, hostOf: HostOf): ContinueDeps => ({
	hostOf,
	adapters,
	writeRules: () => refreshEachHarness(io.env, adapters.values()).problems,
	startSend: (checkout) => startApart(io.env, 'now', checkout),
});

export async function runContinue(args: string[], io: Io, adapters: ReadonlyMap<string, Adapter>, hostOf: HostOf, more: Partial<ContinueDeps> = {}): Promise<number> {
	const { values, positionals } = parseCommandArgs(args, { ...jsonOption, project: { type: 'string' } }, true);
	const [task, ...others] = positionals;
	if (others.length) throw new UsageError('give one Task, or none for the list');
	if (!task) {
		if (values.project !== undefined) throw new UsageError('--project goes with a Task');
		return list(io, values.json, hostOf);
	}
	try {
		const done = await goOn(io, taskIdOf(task), values.project, { ...depsOf(io, adapters, hostOf), ...more });
		if (values.json) printJson(io, { ...done });
		else sayDone(io, done);
		return 0;
	} catch (error) {
		const refused = values.json && refusedJson(error);
		if (refused) printJson(io, { action: 'continue', refused });
		throw error;
	}
}
