// `kalfa memory recent` and `undo`: what agents wrote down lately, for a person
// who looks at it afterwards, and the way back for one of them.
import { placeOfProject } from '../../src/core/memory/homes.ts';
import { loadProject } from '../../src/core/project.ts';
import { type Learned, type LearnedChange, learnedSince, undoLearned } from '../../src/core/memory/recent.ts';
import { type Command, parseCommandArgs, UsageError } from '../../src/cli/command.ts';
import { jsonOption, printJson } from '../../src/cli/json.ts';
import { firstOf, type Item, plural, printList, say } from '../../src/cli/output.ts';

const DAYS = 14;
const DAY_MS = 86_400_000;
const SHORT = 8;

const itemOf = ({ commit, at }: Learned, { kind, id, layer, change, summary }: LearnedChange): Item => ({ state: change === 'added' ? 'new' : change, id: commit.slice(0, SHORT), facts: [at.slice(0, 10), kind, layer], text: `${id}${summary ? `: ${summary}` : ''}` });

/** Rules and records stay when their Modules are off, so what is in them can be looked at then too. */
export const recentCommands: readonly Command[] = [
	{
		name: 'recent',
		audience: 'person',
		summary: 'What agents learned lately: new rules and records',
		usage: '[--days <n>] [--all] [--json]',
		about: `The last ${DAYS} days when --days is not given. Each write counts at once; one that you do not want goes with kalfa memory undo.`,
		runsOff: true,
		async run(args, io) {
			const { values } = parseCommandArgs(args, { ...jsonOption, days: { type: 'string' }, all: { type: 'boolean' } });
			const days = values.days === undefined ? DAYS : Number(values.days);
			if (!Number.isInteger(days) || days < 1) throw new UsageError('--days is a whole number from 1');
			const learned = learnedSince(placeOfProject(io.env, loadProject(io.cwd)), new Date(Date.now() - days * DAY_MS));
			if (values.json) {
				printJson(io, { learned });
				return 0;
			}
			const items = learned.flatMap((write) => write.changes.map((change) => itemOf(write, change)));
			const { shown, left } = firstOf(items, values.all, 'changes');
			printList(io, { title: ['Learned', `${plural(items.length, 'change')} in ${plural(days, 'day')}`], groups: [{ items: shown }], after: items.length ? ['Take one back: kalfa memory undo <commit>'] : [], left });
			return 0;
		},
	},
	{
		name: 'undo',
		audience: 'person',
		summary: 'Take back one write of rules or records',
		usage: '<commit> [--json]',
		about: 'The files are again as they were before it. It is refused when one of them was changed since, and for a write of anything else.',
		runsOff: true,
		async run(args, io) {
			const { values, positionals } = parseCommandArgs(args, jsonOption, true);
			const [commit, ...more] = positionals;
			if (!commit || more.length) throw new UsageError('give one commit (kalfa memory recent)');
			const { what, files } = undoLearned(placeOfProject(io.env, loadProject(io.cwd)), commit);
			if (values.json) printJson(io, { undone: commit, what, files });
			else say(io, `Took back "${what}" (${plural(files, 'file')})`, 'The files of the harnesses follow with kalfa setup install, or with the next session');
			return 0;
		},
	},
];
