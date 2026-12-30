// `kalfa setup modules add` and `remove`: where this machine has Modules from
// besides kalfa itself. Both are the user's: an agent's shell is refused them
// (src/modules/operators-commands.ts), since the code of a Module runs with the
// user's rights.
import { addModules, describeDir, removeModules } from '../../core/module-sources.ts';
import type { ModuleSource } from '../../core/module-source.ts';
import { type Command, parseCommandArgs, UsageError } from '../command.ts';
import { jsonOption, printJson } from '../json.ts';
import { type Item, printList, say } from '../output.ts';
import { orRefusal } from '../refusal.ts';

const DRY = 'dry run: nothing was written';
const options = { ...jsonOption, 'dry-run': { type: 'boolean' } } as const;

/** What the user should see of a Module before it is turned on. */
function itemOf({ name, manifest }: ModuleSource): Item {
	const { summary, requires, events, approvals } = manifest;
	const more: (readonly [string, string])[] = [
		['needs', requires.join(', ')],
		['runs at', Object.keys(events).join(', ')],
		['allows', approvals.allow.join(', ')],
		['asks', approvals.ask.join(', ')],
		['refuses', approvals.deny.join(', ')],
	];
	return { id: name, text: summary, more: more.filter(([, text]) => text) };
}

function one(positionals: readonly string[], what: string): string {
	const [given, ...more] = positionals;
	if (!given || more.length) throw new UsageError(`give ${what}`);
	return given;
}

export const addModulesCommand: Command = {
	name: 'add',
	audience: 'person',
	summary: 'Add the Modules of a folder or of a git repository',
	usage: '<folder or git address> [--ref <branch, tag or commit>] [--path <folder in it>] [--dry-run] [--json]',
	about: 'Yours alone: an agent is refused it, since the code of a Module runs with your rights. A repository is pinned to the commit it is at now; the same command later moves it to the newest one. Nothing is turned on by it.',
	options: [
		['--ref', 'the branch, the tag or the commit; the default branch when left out'],
		['--path', 'the folder in the repository; its root, or modules/ in it, when left out'],
		['--dry-run', 'shows what it holds and writes no settings'],
	],
	async run(args, io) {
		const { values, positionals } = parseCommandArgs(args, { ...options, ref: { type: 'string' }, path: { type: 'string' } }, true);
		const given = one(positionals, 'one folder or one git address');
		const { dir, before, modules, written } = orRefusal(io, 'add', values.json, () => addModules(given, { ref: values.ref, path: values.path, dryRun: values['dry-run'] }, io.cwd, io.env));
		const names = modules.map(({ name }) => name);
		if (values.json) {
			printJson(io, { action: 'add', from: describeDir(dir), before, modules: names, written });
			return 0;
		}
		const moved = before !== undefined && typeof dir !== 'string' ? (before === dir.commit ? 'at the same commit as before' : `it was at ${before.slice(0, 12)}`) : undefined;
		printList(io, { title: [written ? 'Added' : 'Would add', describeDir(dir), ...(moved ? [moved] : [])], groups: [{ items: modules.map(itemOf) }], after: written ? [`Turn one on: kalfa setup enable ${names[0]}`] : [DRY] });
		return 0;
	},
};

export const removeModulesCommand: Command = {
	name: 'remove',
	audience: 'person',
	summary: 'Remove what modules add added, and turn its Modules off',
	usage: '<folder, git address or Module> [--dry-run] [--json]',
	about: 'Yours alone: an agent is refused it. A folder of yours stays as it is; what kalfa fetched of a repository goes.',
	options: [['--dry-run', 'shows the change and writes nothing']],
	async run(args, io) {
		const { values, positionals } = parseCommandArgs(args, options, true);
		const given = one(positionals, 'one folder, git address or Module');
		const { dir, off, written } = orRefusal(io, 'remove', values.json, () => removeModules(given, { dryRun: values['dry-run'] }, io.cwd, io.env));
		if (values.json) printJson(io, { action: 'remove', from: describeDir(dir), off, written });
		else say(io, `${written ? 'Removed' : 'Would remove'} ${describeDir(dir)}`, ...(off.length ? [`note: ${off.join(', ')} ${written ? 'is off now' : 'would be off then'}`] : []), written ? 'next: kalfa setup install' : DRY);
		return 0;
	},
};
