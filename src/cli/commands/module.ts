// `kalfa setup modules`: the Modules this machine can turn on, a line for each,
// with what turns it on here. With a name it shows that Module alone: its
// folder, what it needs and its long description too.
import { KalfaError } from '../../core/errors.ts';
import type { ModuleSwitch } from '../../core/listed-modules.ts';
import { moduleCatalog, type ModuleEntry } from '../../core/module-catalog.ts';
import { type ModuleDirs, moduleDirOrigin } from '../../core/module-dirs.ts';
import { loadProject, type Project, PROJECT_FILE } from '../../core/project.ts';
import { loadSettings } from '../../core/settings.ts';
import { type Command, parseCommandArgs, UsageError } from '../command.ts';
import type { Io } from '../io.ts';
import { jsonOption, moduleJson, printJson } from '../json.ts';
import { type Item, printDetail, printList, say } from '../output.ts';

const SWITCH_LABELS: Record<ModuleSwitch, string> = { machine: 'machine settings', default: 'recommended', project: PROJECT_FILE, required: 'needed by another' };

const turnedOnBy = ({ on }: ModuleEntry): string => on.map((each) => SWITCH_LABELS[each]).join(', ');

const stateOf = ({ problem, on }: ModuleEntry): string => (problem ? 'problem' : on.length ? 'on' : 'off');

/** Those that are on first, then those that kalfa recommends. */
const rankOf = ({ on, recommended }: ModuleEntry): number => (on.length ? 0 : recommended ? 1 : 2);

const NOT_SET_UP = 'not set up, so it does nothing yet';

/** What a person has to do before a Module that is on does anything. */
const setupLine = ({ manifest, on, isSetUp }: ModuleEntry): string | undefined => (on.length && isSetUp === false ? `${NOT_SET_UP}: ${manifest!.setup}` : undefined);

/** Whether to turn on a Module that is off, and why. */
const adviceLine = ({ manifest, on, recommended }: ModuleEntry): string | undefined => (manifest?.why && !on.length ? `${recommended ? 'recommended' : 'not recommended'}: ${manifest.why}` : undefined);

const facts = (rows: readonly (readonly [string, string | undefined])[]) => rows.filter((row): row is readonly [string, string] => row[1] !== undefined);

function itemOf(entry: ModuleEntry): Item {
	return { state: stateOf(entry), id: entry.name, facts: [turnedOnBy(entry)], text: entry.problem ?? entry.manifest!.summary, more: facts([['next', setupLine(entry)], ['advice', adviceLine(entry)]]) };
}

/** How a Module is turned on, for the place the command runs in. */
function howToTurnOn(project: Project | undefined): string[] {
	const machine = 'Turn one on or off for this machine: kalfa setup enable <name>, kalfa setup disable <name>';
	if (!project) return [machine];
	if (!project.file) return [machine, `Turn one on for this repository: kalfa setup init --module <name>, since it has no ${PROJECT_FILE}`];
	return [machine, `Turn one on for this repository: add it to modules: in ${PROJECT_FILE}, then kalfa setup build`];
}

function printModules(io: Io, entries: readonly ModuleEntry[], project: Project | undefined): void {
	const count = (state: string) => entries.filter((entry) => stateOf(entry) === state).length;
	const counts = [`${count('on')} on`, `${count('off')} off`, ...(count('problem') ? [`${count('problem')} with a problem`] : [])];
	const sorted = [...entries].sort((a, b) => rankOf(a) - rankOf(b) || a.name.localeCompare(b.name));
	printList(io, { title: ['Modules', counts.join(', ')], groups: [{ items: sorted.map(itemOf) }], after: howToTurnOn(project) });
}

const namesOrNone = (names: readonly string[] = []): string | undefined => (names.length ? names.join(', ') : undefined);

function printModule(io: Io, entry: ModuleEntry, dirs: readonly string[], project: Project | undefined): void {
	const { name, manifest, folder, on, problem } = entry;
	printDetail(io, {
		title: manifest ? `${name} · ${manifest.summary}` : name,
		facts: [
			['state', on.length ? `on (${turnedOnBy(entry)})` : 'off'],
			['folder', `${folder} (${moduleDirOrigin(dirs.indexOf(folder), io.env)})`],
			['requires', namesOrNone(manifest?.requires)],
			['works with', namesOrNone(manifest?.uses)],
			['first', manifest?.first],
			['problem', problem],
			['next', setupLine(entry)],
			['advice', adviceLine(entry)],
		],
	});
	if (manifest?.about) say(io, '', manifest.about.replace(/\s+/g, ' ').trim());
	const settings = Object.entries(manifest?.settings ?? {}).map(([key, { description }]) => `  ${key}: ${description}`);
	if (settings.length) say(io, '', `Its settings, under settings.${name} of the machine settings or of ${PROJECT_FILE}:`, ...settings);
	if (!on.length) say(io, '', ...howToTurnOn(project));
}

export function modulesCommand(moduleDirs: ModuleDirs): Command {
	return {
		name: 'modules',
		audience: 'person',
		summary: 'The Modules: what each does, and what turns it on here',
		usage: '[<name>] [--json]',
		about: 'With a name: that Module alone, with what it needs, its settings and its long description.',
		old: [{ name: 'module list' }],
		async run(args, io) {
			const { values, positionals } = parseCommandArgs(args, jsonOption, true);
			const [name, ...more] = positionals;
			if (more.length) throw new UsageError('give one Module, or none for all of them');
			const dirs = moduleDirs(io.env);
			const project = loadProject(io.cwd);
			const catalog = moduleCatalog(dirs, { project, machine: loadSettings(io.env), env: io.env });
			const entries = catalog.modules.filter((module) => name === undefined || module.name === name);
			if (name !== undefined && !entries.length) throw new KalfaError(`no Module '${name}' in the Module folders\nAll of them: kalfa setup modules`);
			if (values.json) {
				printJson(io, { modules: entries.map(moduleJson), unknown: catalog.unknown, problems: catalog.problems });
				return 0;
			}
			if (name === undefined) printModules(io, entries, project);
			else printModule(io, entries[0]!, dirs, project);
			if (catalog.notice) io.err(`kalfa: ${catalog.notice}`);
			for (const problem of catalog.problems) io.err(`kalfa: ${problem}`);
			return 0;
		},
	};
}
