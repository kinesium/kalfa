// `kalfa setup import`: takes in what another program kept before kalfa did
// (src/core/import.ts), such as the tasks, ideas and lessons of Castro.
import { importAll, type ImportItem, type ImportKind, type ImportReport, parseImport } from '../../core/import.ts';
import { loadSettings, memoryBudgets } from '../../core/settings.ts';
import { type Command, parseCommandArgs } from '../command.ts';
import type { Io } from '../io.ts';
import { jsonOption, printJson } from '../json.ts';
import { type Item, plural, printList } from '../output.ts';

const NAMES: Readonly<Record<ImportKind, string>> = { task: 'Task', rule: 'rule', record: 'Memory record', note: 'Note' };

/** How many of each kind, as `3 Tasks, 1 rule`. */
const counted = (items: readonly ImportItem[]): string =>
	(Object.keys(NAMES) as ImportKind[])
		.map((kind) => ({ kind, count: items.filter((item) => item.kind === kind).length }))
		.flatMap(({ kind, count }) => (count ? [plural(count, NAMES[kind])] : []))
		.join(', ');

function printReport(io: Io, from: string, { added, there, left }: ImportReport, isTrial: boolean): void {
	const layers = [...new Set(added.map(({ layer }) => layer))].sort();
	printList(io, {
		title: ['Import', from, isTrial ? 'nothing was written' : counted(added) || 'nothing new'],
		groups: [
			{ items: layers.map((layer): Item => ({ id: layer, text: counted(added.filter((item) => item.layer === layer)) })) },
			...(left.length ? [{ title: 'What cannot come', items: left.map(({ kind, id, why }): Item => ({ id: `${NAMES[kind]} ${id}`, text: why })) }] : []),
		],
		after: there.length ? [`There already, and left as they are: ${counted(there)}`] : [],
	});
}

export const importCommand: Command = {
	name: 'import',
	audience: 'program',
	summary: 'Take in the Tasks, rules and Notes of another program',
	usage: '[--dry-run] [--json]   (the document is JSON on stdin)',
	about: 'docs/contract.md has the document. Each comes with the times it had there. What has an id that is there already stays as it is, so the same document can come again.',
	options: [['--dry-run', 'says what would come, and writes nothing']],
	async run(args, io) {
		const { values } = parseCommandArgs(args, { ...jsonOption, 'dry-run': { type: 'boolean' } });
		const isTrial = values['dry-run'] ?? false;
		const document = parseImport(await io.stdin());
		const report = importAll(document, { ruleChars: memoryBudgets(loadSettings(io.env)).ruleChars }, io.env, isTrial);
		if (values.json) printJson(io, { ...report });
		else printReport(io, document.from, report, isTrial);
		return 0;
	},
};
