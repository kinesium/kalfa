// The commands that change where the work of a Task stands now (ADR 0008): its
// live part, its goal and its branches, which session works on it, and whether
// it is open again. A Section, which says what was done, is never changed.
import { KalfaError } from '../../../src/core/errors.ts';
import type { HomeSyncOf } from '../../../src/core/home-sync.ts';
import { markWord, namedTask, takeOn } from '../../../src/core/own-task.ts';
import { checkLive, isEmptyLive, type Live, livePart, type LivePart, LIVE_PARTS, noLive, STEPS, stepsDone, withPart } from '../../../src/core/task-live.ts';
import { branchFields, DONE_WHEN_PART, liveParts, type Parts, taskBranches, type TaskHeader, type TaskRecord } from '../../../src/core/task-record.ts';
import { changeRecord, taskProject } from '../../../src/core/task-store.ts';
import { WORK_KINDS } from '../../../src/core/work-kind.ts';
import { choiceOf, type Command, parseCommandArgs, UsageError } from '../../../src/cli/command.ts';
import { requireProject } from '../../../src/cli/project.ts';
import { reopenNotes, tellNotes } from '../note-task.ts';
import { briefOf } from '../parts.ts';
import { namedRecord, openRecord, requireOpen, requirePlan, taskId } from './task.ts';

const taskOption = { task: { type: 'string' } } as const;

const oneLineOf = (text: string | undefined): string | undefined => text?.replace(/\s+/g, ' ').trim();

/** The live part with the given parts in the place of its own. */
function withParts(live: Live | undefined, parts: Parts): Live | undefined {
	const next = [...parts].reduce((now, [name, text]) => withPart(now, name as LivePart, text), live ?? noLive());
	return isEmptyLive(next) ? undefined : checkLive(next);
}

/** What the live part holds, for the one who changed it. */
function liveSummary(live: Live | undefined): string {
	if (!live) return 'nothing in its live part';
	const texts = LIVE_PARTS.filter((part) => part !== STEPS && livePart(live, part));
	return [...(live.steps.length ? [stepsDone(live)] : []), ...texts.map((part) => part.toLowerCase())].join(', ');
}

export function liveCommands(homeSyncOf?: HomeSyncOf): readonly Command[] {
	const update: Command = {
		name: 'update',
		old: [],
		audience: 'agent',
		summary: 'Change where a Task stands: steps, decisions, questions',
		usage: [
			"[--task <id>] <<'EOF'\n**Steps:**\n- [x] …\n- [ ] …\n**Decisions:** …\n**Questions:** …\n**Files:** …\n**Notes:** …\nEOF",
			'[--task <id>] [--goal <goal>] [--done-when <finish line>] [--kind <kind>] [--plan <path>] [--add-branch <branch>]... [--remove-branch <branch>]...   (nothing is read from stdin)',
		],
		options: [['--kind', `the kind of the work: ${WORK_KINDS.join(', ')}`]],
		about: 'Each part that you give takes the place of the one that is there; "none" clears it, and the parts that you leave out stay. All of it loads into every session of the Task, so it has a limit: what is done goes into a Section.',
		async run(args, io) {
			const { values } = parseCommandArgs(args, { ...taskOption, goal: { type: 'string' }, 'done-when': { type: 'string' }, kind: { type: 'string' }, plan: { type: 'string' }, 'add-branch': { type: 'string', multiple: true }, 'remove-branch': { type: 'string', multiple: true } });
			const [goal, doneWhen] = [oneLineOf(values.goal), oneLineOf(values['done-when'])];
			const kind = choiceOf('kind', values.kind, WORK_KINDS);
			const [add, remove] = [values['add-branch'] ?? [], values['remove-branch'] ?? []];
			const inHeader = [goal, doneWhen, kind, values.plan].some((each) => each !== undefined) || add.length + remove.length > 0;
			const project = requireProject(io);
			if (values.plan) requirePlan(project, values.plan);
			const parts = inHeader ? new Map() : liveParts(await io.stdin());
			if (!inHeader && !parts.size) throw new UsageError('give at least one part on stdin, such as **Steps:**, or an option');
			const { id } = await openRecord(project, taskId(project, values.task, io.env), io.env, homeSyncOf);
			const changeHeader = ({ branch, branches, ...header }: TaskHeader): TaskHeader => ({
				...header,
				...(goal && { goal }),
				...(doneWhen && { 'done-when': doneWhen }),
				...(kind && { kind }),
				...(values.plan && { plan: values.plan }),
				...branchFields([...taskBranches({ branch, branches }).filter((each) => !remove.includes(each)), ...add]),
			});
			const { live, header } = changeRecord(project.root, id, io.env, 'update', (current) => {
				const record = requireOpen(current, id);
				if (add.length && record.header.parts && !taskBranches(record.header).length) throw new KalfaError(`Task '${id}' has a name and parts, so its session works in the main checkout and has no branch; give the change to a worker (kalfa agents worker --branch <name>)`);
				return { ...record, header: inHeader ? changeHeader(record.header) : record.header, live: withParts(record.live, parts) };
			});
			const branches = taskBranches(header);
			io.out(`Task ${id} updated: ${inHeader ? `${header.goal}${header['done-when'] ? `; done when ${header['done-when']}` : ''}${header.kind ? `; of the kind ${header.kind}` : ''}; ${branches.length ? `on ${branches.join(', ')}` : 'on no branch'}` : liveSummary(live)}`);
			markWord(io.env, project.root, id);
			return 0;
		},
	};

	const step: Command = {
		name: 'step',
		old: [],
		audience: 'agent',
		summary: 'Tick a step of a Task, or add one',
		usage: ['<n>... [--undo] [--task <id>]', '--add "<step>" [--task <id>]'],
		about: 'The steps are counted from 1, in the order that the Task shows them.',
		options: [['--undo', 'the step is open again']],
		async run(args, io) {
			const { values, positionals } = parseCommandArgs(args, { ...taskOption, undo: { type: 'boolean' }, add: { type: 'string' } }, true);
			const numbers = positionals.map(Number);
			const text = oneLineOf(values.add);
			if ((!numbers.length && !text) || numbers.some((n) => !Number.isInteger(n) || n < 1)) throw new UsageError('give the numbers of the steps, or a new step with --add');
			const project = requireProject(io);
			const { id } = await openRecord(project, taskId(project, values.task, io.env), io.env, homeSyncOf);
			const { live } = changeRecord(project.root, id, io.env, text ? 'step added' : `step ${numbers.join(', ')} ${values.undo ? 'open again' : 'done'}`, (current) => {
				const record = requireOpen(current, id);
				const { steps, texts } = record.live ?? noLive();
				const missing = numbers.find((n) => n > steps.length);
				if (missing) throw new KalfaError(`Task ${id} has ${steps.length ? `${steps.length} steps` : 'no steps'}, and no step ${missing}`);
				const ticked = steps.map((each, i) => (numbers.includes(i + 1) ? { ...each, done: !values.undo } : each));
				return { ...record, live: checkLive({ steps: [...ticked, ...(text ? [{ text, done: false }] : [])], texts }) };
			});
			const next = live!.steps.findIndex(({ done }) => !done);
			io.out(`Task ${id}: ${stepsDone(live!)}${next < 0 ? '' : `; next is ${next + 1}. ${live!.steps[next]!.text}`}`);
			markWord(io.env, project.root, id);
			return 0;
		},
	};

	const switchTo: Command = {
		name: 'switch',
		old: [],
		audience: 'agent',
		summary: 'Make another open Task the one of this session',
		usage: '<id>',
		about: 'The commands of the session are about this Task then, whatever Task the branch has, until another branch is checked out. It prints the brief of the Task.',
		async run(args, io) {
			const [name, ...more] = parseCommandArgs(args, {}, true).positionals;
			if (!name || more.length) throw new UsageError('give the id of one Task (kalfa planner task list)');
			if (namedTask(io.env)) throw new KalfaError('this session was started for its Task and keeps it');
			const project = requireProject(io);
			const record = await openRecord(project, taskId(project, name, io.env), io.env, homeSyncOf);
			const { id } = record;
			takeOn(io.env, project.root, id);
			io.out(`This session works on Task ${id} now.\n\n${briefOf(record, project.root, io.env)}`);
			return 0;
		},
	};

	const reopen: Command = {
		name: 'reopen',
		old: [],
		audience: 'agent',
		summary: 'Open a closed Task again',
		usage: '[--task <id>]',
		about: 'What its close said stays in the record as a Section.',
		async run(args, io) {
			const { values } = parseCommandArgs(args, taskOption);
			const project = requireProject(io);
			const { id } = await namedRecord(project, taskId(project, values.task, io.env), io.env, homeSyncOf);
			changeRecord(project.root, id, io.env, 'reopen', (current) => {
				if (!current) throw new KalfaError(`no Task Record '${id}'`);
				if (current.header.status === 'open') throw new KalfaError(`Task '${id}' is open`);
				return opened(current);
			});
			io.out(`Task ${id} is open again`);
			takeOn(io.env, project.root, id);
			tellNotes(io, reopenNotes(id, taskProject(project.root, io.env), io.env), 'is open again with it');
			return 0;
		},
	};

	return [update, step, switchTo, reopen];
}

/** The record before it was closed, with its close as the last Section. */
function opened({ close, ...record }: TaskRecord): TaskRecord {
	const { closed, 'closed-at': closedAt, reconciled: _, ...header } = record.header;
	const { [DONE_WHEN_PART]: answer, ...parts } = Object.fromEntries(close ?? []);
	const found = [parts.Found, answer && `${DONE_WHEN_PART}: ${answer}`].filter(Boolean).join('\n\n');
	const said = new Map(Object.entries({ Done: 'The Task was closed.', ...parts, ...(found && { Found: found }) }));
	return { ...record, header: { ...header, status: 'open' }, sections: close ? [...record.sections, { title: `Closed on ${closed}`, ...(closedAt && { closedAt }), parts: said }] : record.sections };
}
