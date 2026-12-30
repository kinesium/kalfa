// `kalfa setup enable` / `disable`: turns a Module on or off for this machine,
// in the machine settings alone; a repository's `kalfa.yaml` stays the
// repository's. What the Module requires goes on with it, and what requires it
// goes off with it. It names kalfa setup install and does not run it, since
// that writes the user settings of the harnesses. Both are the user's: an
// agent's shell is refused them (src/modules/operators-commands.ts).
import { machineModules, moduleSwitches } from '../../core/listed-modules.ts';
import { moduleCatalog } from '../../core/module-catalog.ts';
import type { ModuleDirs } from '../../core/module-dirs.ts';
import { currentNames, standIn } from '../../core/module-names.ts';
import { turnOff, turnOn } from '../../core/module-switch.ts';
import { loadProject, moduleName, PROJECT_FILE } from '../../core/project.ts';
import { FolderModules } from '../../core/registry.ts';
import { loadSettings, settingsPath } from '../../core/settings.ts';
import { editSettings } from '../../core/settings-edit.ts';
import { type Command, parseCommandArgs, UsageError } from '../command.ts';
import type { Io } from '../io.ts';
import { jsonOption, type ModuleChangeJson, printJson } from '../json.ts';
import { say } from '../output.ts';
import { orRefusal, Refusal } from '../refusal.ts';

type Action = ModuleChangeJson['action'];

const NEXT = 'kalfa setup install';
const ALL = 'All of them: kalfa setup modules';

/** Why the other Modules go along. */
const alongNote = (action: Action, name: string, also: readonly string[]): string =>
	action === 'enable' ? `${also.join(', ')} ${also.length > 1 ? 'go' : 'goes'} on too, since ${name} needs ${also.length > 1 ? 'them' : 'it'}` : `${also.join(', ')} ${also.length > 1 ? 'go' : 'goes'} off too, since ${also.length > 1 ? 'they need' : 'it needs'} ${name}`;

function change(action: Action, called: string, dryRun: boolean, io: Io, dirs: readonly string[]): ModuleChangeJson {
	const name = standIn(called);
	const { env } = io;
	const registry = new FolderModules(dirs);
	const project = loadProject(io.cwd);
	const machine = loadSettings(env);
	const entry = moduleCatalog(dirs, { project, machine, env }).modules.find((module) => module.name === name);
	// A name that only a list holds can still be taken out of it.
	if (!entry && !(action === 'disable' && currentNames(machine.modules ?? []).includes(name))) throw new Refusal('unknown-module', `no Module '${name}' in the Module folders\n${ALL}`);
	if (action === 'enable' && entry?.problem) throw new Refusal('broken-module', `the Module ${name} cannot be turned on: ${entry.problem}`);

	const before = machineModules(machine, registry, env);
	const changes = before.includes(name) !== (action === 'enable');
	const edit = action === 'enable' ? turnOn : turnOff;
	const after = changes ? editSettings(env, (settings) => edit(settings, name, registry, env), { dryRun }) : machine;
	const now = machineModules(after, registry, env);
	const also = [...now.filter((each) => !before.includes(each)), ...before.filter((each) => !now.includes(each))].filter((each) => each !== name);
	const on = moduleSwitches(name, { project, machine: after, env }, registry);
	const notes = [
		...(called === name ? [] : [`${called} is now ${name}`]),
		...(changes ? [] : [`${name} is ${action === 'enable' ? 'on' : 'off'} already on this machine`]),
		...(also.length ? [alongNote(action, name, also)] : []),
		...(action === 'disable' && on.includes('project') ? [`${PROJECT_FILE} of this repository still turns ${name} on here`] : []),
		...(action === 'enable' && entry?.isSetUp === false ? [`${name} is not set up, so it does nothing yet: ${entry.manifest!.setup}`] : []),
	];
	return { action, module: name, changes, written: changes && !dryRun, settings: settingsPath(env), also, on, notes, ...(changes && { next: NEXT }) };
}

function print(io: Io, { action, module, changes, written, settings, notes, next }: ModuleChangeJson): void {
	const what = `${module} ${action === 'enable' ? 'on' : 'off'} for this machine in ${settings}`;
	if (changes) say(io, written ? `Turned ${what}` : `Would turn ${what}`);
	say(io, ...notes.map((note) => `note: ${note}`), ...(written && next ? [`next: ${next}`] : []), ...(changes && !written ? ['dry run: nothing was written'] : []));
}

function switchCommand(action: Action, moduleDirs: ModuleDirs): Command {
	return {
		name: action,
		audience: 'person',
		summary: `Turn a Module ${action === 'enable' ? 'on' : 'off'} for this machine`,
		usage: '<module> [--dry-run] [--json]',
		about: `Yours alone: an agent is refused it. It changes the machine settings and no ${PROJECT_FILE}; ${NEXT} has to follow. ${action === 'enable' ? 'What the Module needs goes on with it.' : 'What needs the Module goes off with it.'}`,
		options: [['--dry-run', 'shows the change and writes nothing']],
		async run(args, io) {
			const { values, positionals } = parseCommandArgs(args, { ...jsonOption, 'dry-run': { type: 'boolean' } }, true);
			const [name, ...more] = positionals;
			if (!name || more.length) throw new UsageError('give the name of one Module');
			if (!moduleName.safeParse(name).success) throw new UsageError('a Module name is lower-case letters, digits and dashes');
			const done = orRefusal(io, action, values.json, () => change(action, name, values['dry-run'] ?? false, io, moduleDirs(io.env)));
			if (values.json) printJson(io, { ...done });
			else print(io, done);
			return 0;
		},
	};
}

export const enableCommand = (moduleDirs: ModuleDirs): Command => switchCommand('enable', moduleDirs);
export const disableCommand = (moduleDirs: ModuleDirs): Command => switchCommand('disable', moduleDirs);
