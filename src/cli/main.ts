import { KalfaError } from '../core/errors.ts';
import { isModuleOn } from '../core/listed-modules.ts';
import { hasWritten } from '../core/memory/home.ts';
import { countOldName } from '../core/old-names.ts';
import { loadProject } from '../core/project.ts';
import { registryOf } from '../core/registry.ts';
import { loadSettings } from '../core/settings.ts';
import { adapters } from '../adapters/index.ts';
import { type ModuleCommands, UsageError } from './command.ts';
import { type Commands, commandsOf } from './commands/index.ts';
import { currentHarness, inHarness } from './current-harness.ts';
import { type HelpView, printCommandHelp, printGroupHelp, printKalfaHelp, turnOn, usageLines } from './help.ts';
import type { Io } from './io.ts';
import { type CommandTree, entriesBelow, entriesOnceBelow, find, type Found, nearest, onceAlone } from './tree.ts';
import { version } from './version.ts';

export { version };

/** Every command that `env` can reach. */
export const commandTree = (env: NodeJS.ProcessEnv = {}): Promise<CommandTree> => commandsOf(env).tree();

const HELP: ReadonlySet<string> = new Set(['--help', '-h']);
const ALL = '--agent';

const isOn = ({ name, itself }: ModuleCommands, { cwd, env }: Io): boolean => itself === true || isModuleOn(name, { project: loadProject(cwd), machine: loadSettings(env), env });

function helpView(args: readonly string[], io: Io): HelpView {
	return {
		all: args.includes(ALL) || currentHarness(io.env, adapters) !== undefined,
		isOn(module) {
			try {
				return isOn(module, io);
			} catch (error) {
				// The help is what a person reads when something is broken.
				if (error instanceof KalfaError) return undefined;
				throw error;
			}
		},
	};
}

const unknownLines = (tree: CommandTree, argv: readonly string[], { word, within }: Extract<Found, { kind: 'none' }>): string[] => {
	const near = nearest(tree, argv);
	return [
		within ? `kalfa ${within}: there is no command '${word}'` : `kalfa: there is no Module '${word}'`,
		near.length ? `Did you mean: ${near.map((name) => `kalfa ${name}`).join(', ')}` : `See: kalfa ${within ? `${within} ` : ''}--help`,
	];
};

type Called = Extract<Found, { kind: 'command' }>;

/** The name in front of an error. An old name keeps its first word, which booster cuts off. */
const calledName = ({ entry, old }: Called): string => (old || !entry.module ? (old?.name ?? entry.name).split(' ')[0]! : entry.name);

/** What the sync has to do after a command that wrote to a Memory home. */
async function followWrite(env: NodeJS.ProcessEnv): Promise<void> {
	const registry = registryOf(env);
	if (hasWritten() && registry.has('sync')) (await registry.get('sync')!.code!()).followWrite?.(env);
}

async function runCommand(called: Called, io: Io): Promise<number> {
	const { entry, args, old } = called;
	const { command, module } = entry;
	try {
		if (module && !command.runsOff && !isOn(module, io)) throw new KalfaError(turnOn(module.name).join('\n'));
		return await (old?.run ?? command.run)(args, io);
	} catch (error) {
		if (!(error instanceof KalfaError)) throw error;
		const isUsage = error instanceof UsageError;
		io.err([`kalfa ${calledName(called)}: ${error.message}`, ...(isUsage ? usageLines(entry) : [])].join('\n'));
		return isUsage ? 2 : 1;
	} finally {
		if (!command.sends) await followWrite(io.env);
	}
}

/** Says the new name where somebody reads it. It comes last, since booster takes the first line of stderr as the reason of a failure. */
function noteOldName({ entry, args, old }: Called, io: Io): void {
	if (old && entry.command.audience !== 'program' && !args.includes('--json')) io.err(`kalfa ${old.name} is now kalfa ${entry.name}`);
}

/** Says that a command line names nothing: the nearest right names, or for the first word of old names, such as `task`, the commands it had. */
async function sayUnknown(argv: readonly string[], found: Extract<Found, { kind: 'none' }>, asksHelp: boolean, commands: Commands, io: Io): Promise<number> {
	const tree = await commands.tree();
	const [first = '', ...rest] = argv;
	const once = rest.length && !asksHelp ? [] : entriesOnceBelow(tree, first);
	if (found.within || !once.length) {
		io.err(unknownLines(tree, argv, found).join('\n'));
		return 2;
	}
	const lines = once.map((entry) => `  kalfa ${entry.name}`).join('\n');
	(asksHelp ? io.out : io.err)(`kalfa ${first} is gone. Its commands now:\n${lines}`);
	return asksHelp ? 0 : 2;
}

/** Runs one kalfa command line and returns the exit code. */
export async function main(argv: string[], given: Io): Promise<number> {
	const io = { ...given, env: inHarness(given.env, adapters) };
	const [first] = argv;
	if (first === 'version' || first === '--version' || first === '-v') {
		io.out(version);
		return 0;
	}
	const commands = commandsOf(io.env);
	if (first === undefined) {
		// The help in the place of an answer is an error, so a pipe does not take it for one.
		printKalfaHelp({ ...io, out: io.err }, await commands.tree(), version, helpView(argv, io));
		return 2;
	}
	const asksHelp = argv.some((arg) => HELP.has(arg));
	if (first === 'help' || HELP.has(first) || (first === ALL && asksHelp)) {
		printKalfaHelp(io, await commands.tree(), version, helpView(argv, io));
		return 0;
	}

	let tree: CommandTree;
	try {
		tree = await commands.tree(first);
	} catch (error) {
		if (!(error instanceof KalfaError)) throw error;
		io.err(`kalfa ${first}: the Module ${first} is left out: ${error.message}\nWhat is wrong with it: kalfa setup modules check ${first}`);
		return 1;
	}
	let found: Found;
	try {
		found = (asksHelp ? undefined : onceAlone(tree, argv)) ?? find(tree, argv);
	} catch (error) {
		// A name that is gone says why.
		if (!(error instanceof UsageError)) throw error;
		io.err(`kalfa ${first}: ${error.message}`);
		return 2;
	}
	if (found.kind === 'group') {
		printGroupHelp(io, tree, found.name, found.group, found.module, helpView(argv, io));
		return 0;
	}
	if (found.kind === 'none') return sayUnknown(argv, found, asksHelp, commands, io);
	if (asksHelp) {
		printCommandHelp(io, found.entry, entriesBelow(tree, found.entry.name));
		return 0;
	}
	// Before the run, since an uninstall takes the count away with the rest of the cache.
	if (found.old) countOldName(io.env, found.old.name);
	const code = await runCommand(found, io);
	noteOldName(found, io);
	return code;
}
