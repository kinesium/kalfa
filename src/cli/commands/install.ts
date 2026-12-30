// `kalfa setup install` / `uninstall`: kalfa's hooks, the status-tap and the
// approvals and skills of the machine's Modules in the user settings of a
// harness whose Adapter has them, and the Personal layer's rules (its Rule pack)
// as files where a harness loads them. The hooks and the tap run the built files
// of the kalfa that installs them, with the Node it ran on where a hook's PATH has
// none (core/hook-node.ts), so run `kalfa setup install` again after the package or
// Node moves. A harness that speaks the contract (src/contract) loads all of this
// itself, so an install for one writes no settings of any harness.
//
// A Module can have its own part on the machine (a MachineStep, such as the herdr
// Module's Herdr plugin); it runs after the settings, and install.yaml records it
// so uninstall, or an install with the Module off, undoes only what install did.
import { existsSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { quote } from 'shell-quote';
import type { Adapter } from '../../adapters/adapter.ts';
import { noApprovals, planApprovals } from '../../core/approvals.ts';
import { KalfaError } from '../../core/errors.ts';
import { forgetHookNode, recordHookNode } from '../../core/hook-node.ts';
import { linkIntegration } from '../../core/integrations.ts';
import { applyUser, type InstallState, NOTHING, readInstallState, type UserWants, writeInstallState } from '../../core/install.ts';
import { activeModules, listNotice, machineList } from '../../core/listed-modules.ts';
import type { MachineStep } from '../../core/machine-step.ts';
import { machineCacheDir } from '../../core/machine-paths.ts';
import type { ModuleDirs } from '../../core/module-dirs.ts';
import { skillFolders } from '../../core/module-skills.ts';
import { loadModuleSource, type ModuleSource } from '../../core/module-source.ts';
import { FolderModules, type Registry } from '../../core/registry.ts';
import type { PlannedRules } from '../../core/rules/files.ts';
import { planUserRules } from '../../core/rules/user-files.ts';
import { loadSettings } from '../../core/settings.ts';
import type { PlannedLink } from '../../core/user-links.ts';
import { type Command, parseCommandArgs, UsageError } from '../command.ts';
import type { Io } from '../io.ts';
import { say } from '../output.ts';

function home(env: NodeJS.ProcessEnv): string {
	if (!env.HOME) throw new KalfaError('HOME is not set');
	return env.HOME;
}

function built(path: string): string {
	if (!existsSync(path)) throw new KalfaError(`${path} does not exist; run npm run build`);
	return path;
}

/** The Modules that read the usage limits, which the status-line tap saves. */
const READS_LIMITS: readonly string[] = ['meter', 'herdr'];

/** What the Modules of this machine have to install. */
export interface MachineModules {
	/** Those that are on for the whole machine. */
	sources: ModuleSource[];
	/** The own part of each Module that has one and is on, or was on at the last install. */
	steps: ReadonlyMap<string, MachineStep>;
	/** What the settings name that is no Module here. */
	unknown: string[];
}

/** The own part of each Module of `names` that has one. */
async function machineSteps(registry: Registry, names: Iterable<string>): Promise<Map<string, MachineStep>> {
	const steps = new Map<string, MachineStep>();
	for (const name of names) {
		const machine = (await registry.get(name)?.code?.())?.machine;
		if (machine) steps.set(name, machine);
	}
	return steps;
}

/** The Modules of this machine; `recorded` are those whose step ran before. One that is on and cannot be read stops the install. */
export async function machineModules(env: NodeJS.ProcessEnv, dirs: readonly string[], recorded: readonly string[]): Promise<MachineModules> {
	const registry = new FolderModules(dirs);
	const { modules, unknown, problems } = activeModules(registry, { project: undefined, machine: loadSettings(env), env });
	if (problems.length) throw new KalfaError(problems.join('\n'));
	const names = modules.map(({ name }) => name);
	return { sources: names.map((name) => loadModuleSource(dirs, name)), steps: await machineSteps(registry, new Set([...names, ...recorded])), unknown };
}

/** What `kalfa setup install` wants in each harness's user settings; `kalfa setup doctor` compares the settings with it. */
export function installWants(env: NodeJS.ProcessEnv, { sources, steps }: MachineModules, packageRoot: string): (adapter: Adapter) => UserWants {
	const isOn = (name: string) => sources.some((source) => source.name === name);
	const shim = quote([built(join(packageRoot, 'dist', 'kalfa-hook'))]);
	const agentEnv = Object.assign({}, ...sources.map((source) => steps.get(source.name)?.agentEnv?.({ env, moduleDir: source.dir, dryRun: true }) ?? {})) as Record<string, string>;
	return (adapter) => ({
		...(isOn('rules') && userRules(env, adapter)),
		links: userLinks(env, adapter, sources),
		hook: (event) => `${shim} ${adapter.name} ${event}`,
		...(READS_LIMITS.some(isOn) && { tap: quote([built(join(packageRoot, 'dist', 'adapters', adapter.name, 'status-tap'))]) }),
		approvals: planApprovals(sources, adapter.user!.approvals),
		sets: ({ module }) => isOn(module),
		agentEnv,
	});
}

/** The Personal layer's Instruction files where the harness loads files of instructions; a broken file in the Rule pack stops the install. */
function userRules(env: NodeJS.ProcessEnv, adapter: Adapter): { rules?: PlannedRules } {
	const layout = adapter.user?.rules;
	if (!layout || !adapter.capabilities.has('instruction-file')) return {};
	const { problems, ...rules } = planUserRules(env, { layout, capabilities: adapter.capabilities });
	if (problems.length) throw new KalfaError(`the Personal layer's Rule pack: ${problems.join('; ')} (fix the file by hand, then try again)`);
	return { rules };
}

/** The skills and the rules of the Modules, where the harness finds them in a folder of the user. */
function userLinks(env: NodeJS.ProcessEnv, { user, project, capabilities }: Adapter, sources: readonly ModuleSource[]): PlannedLink[] {
	const skills = capabilities.has('skills') && user?.rules ? sources.flatMap((source) => skillFolders(source, env)) : [];
	const rules = capabilities.has('instruction-file') && project ? sources.flatMap((source) => source.rules.map((rule) => ({ source, rule }))) : [];
	return [
		...skills.map(({ name, dir }): PlannedLink => ({ what: 'skill', name, source: dir, target: user!.rules!.skillDir(name) })),
		// A rule of a Module has the form that these harnesses read, and its path below a repository is the one below HOME.
		...rules.map(({ source, rule }): PlannedLink => ({ what: 'rule', name: rule.name, source: join(source.dir, 'rules', `${rule.name}.md`), target: project!.rule(source.name, rule).path })),
	];
}

/** The changes `kalfa setup install` would make in each harness's user settings, without writing them. */
export function pendingInstall(adapters: ReadonlyMap<string, Adapter>, env: NodeJS.ProcessEnv, wants: (adapter: Adapter) => UserWants): Array<{ harness: string; changes: string[] }> {
	const state = readInstallState(env);
	return [...adapters.values()]
		.filter((adapter) => adapter.user)
		.map((adapter) => {
			const result = applyUser(home(env), adapter.user!, wants(adapter), state.harnesses[adapter.name], { dryRun: true });
			return { harness: adapter.name, changes: result.changed ? result.report : [] };
		});
}

/**
 * Installs the step of each Module in `want`, and undoes a step install ran
 * before whose Module is no longer wanted; `state.steps` follows. A step that
 * fails is reported, stays recorded, and the others still run; the exit code
 * says so.
 */
function applySteps(steps: ReadonlyMap<string, MachineStep>, want: readonly string[], dirs: readonly string[], state: InstallState, io: Io, dryRun: boolean): number {
	let code = 0;
	for (const [name, step] of steps) {
		const install = want.includes(name);
		if (!install && !state.steps.includes(name)) continue;
		say(io, `${name} Module:`);
		const recorded = new Set(state.steps).add(name);
		try {
			const context = { env: io.env, moduleDir: loadModuleSource(dirs, name).dir, dryRun };
			for (const line of install ? step.install(context) : step.uninstall(context)) say(io, `  ${line}`);
			if (!install) recorded.delete(name);
		} catch (error) {
			const { stderr, message } = error as { stderr?: string | Buffer; message?: string };
			io.err(`kalfa: the ${name} Module's step failed: ${String(stderr || message || error).trim()}`);
			code = 1;
		}
		state.steps = [...recorded];
	}
	return code;
}

/** The harnesses that a command is for: those that `--harness` names, else every one that kalfa has an Adapter for and those that it was installed for before. */
function harnessesOf(named: readonly string[] | undefined, adapters: ReadonlyMap<string, Adapter>, state: InstallState): string[] {
	const names = named?.length ? named : [...adapters.keys(), ...Object.keys(state.harnesses)];
	const wrong = names.find((name) => !/^[a-z][a-z0-9-]*$/.test(name));
	if (wrong !== undefined) throw new UsageError(`'${wrong}' is no name of a harness: lower-case letters, digits and dashes`);
	return [...new Set(names)];
}

/**
 * Runs `wants` for each of the harnesses: first as a dry run for all of them,
 * so a problem in one writes nothing anywhere, then for real. One without an
 * Adapter speaks the contract and has no settings to write.
 */
function applyHarnesses(names: readonly string[], adapters: ReadonlyMap<string, Adapter>, io: Io, wants: (adapter: Adapter) => UserWants, state: InstallState, { dryRun, remove }: { dryRun: boolean; remove: boolean }): void {
	const users = names.flatMap((name) => adapters.get(name) ?? []).filter((adapter) => adapter.user);
	const speaking = names.filter((name) => !adapters.has(name));
	for (const adapter of users) applyUser(home(io.env), adapter.user!, wants(adapter), state.harnesses[adapter.name], { dryRun: true });
	for (const name of speaking) linkIntegration(name, home(io.env), { remove, dryRun: true });
	for (const adapter of users) {
		const result = applyUser(home(io.env), adapter.user!, wants(adapter), state.harnesses[adapter.name], { dryRun });
		say(io, `${adapter.name}: ${result.path}`);
		for (const line of result.report) say(io, `  ${line}`);
		state.harnesses[adapter.name] = result.owned;
	}
	for (const name of speaking) {
		say(io, `${name}: it asks kalfa itself, so no settings of it are written`, ...linkIntegration(name, home(io.env), { remove, dryRun }).map((line) => `  ${line}`));
		state.harnesses[name] = { approvals: noApprovals() };
	}
	if (remove) for (const name of names) delete state.harnesses[name];
}

const harnessOption = { harness: { type: 'string', multiple: true } } as const;

export function installCommand(adapters: ReadonlyMap<string, Adapter>, moduleDirs: ModuleDirs, packageRoot: () => string): Command {
	return {
		name: 'install',
		audience: 'person',
		summary: 'Put kalfa into the user settings of the harnesses',
		usage: '[--harness <name>]... [--dry-run]',
		about: "It writes the hooks, the approvals and the skills of the machine's Modules, the rules of the Personal layer and the settings that these Modules need, then runs the own steps of those Modules. A harness that speaks kalfa's contract, such as Castro, needs no settings.",
		options: [
			['--harness', 'only this one; every other harness stays as it is'],
			['--dry-run', 'shows the changes and writes nothing'],
		],
		old: [{ name: 'install' }],
		async run(args, io) {
			const { values } = parseCommandArgs(args, { ...harnessOption, 'dry-run': { type: 'boolean' } });
			const dryRun = values['dry-run'] ?? false;
			const dirs = moduleDirs(io.env);
			const state = readInstallState(io.env);
			const names = harnessesOf(values.harness, adapters, state);
			const machine = await machineModules(io.env, dirs, state.steps);
			const notice = listNotice([machineList(loadSettings(io.env))]);
			if (notice) io.err(`kalfa: ${notice}`);
			if (machine.unknown.length) io.err(`kalfa: the machine settings turn on ${machine.unknown.join(', ')}, and no Module folder holds it`);
			applyHarnesses(names, adapters, io, installWants(io.env, machine, packageRoot()), state, { dryRun, remove: false });
			for (const line of recordHookNode(io.env, dryRun)) say(io, line);
			const code = applySteps(machine.steps, machine.sources.map(({ name }) => name), dirs, state, io, dryRun);
			if (dryRun) say(io, 'dry run: nothing was written');
			else writeInstallState(io.env, state);
			return code;
		},
	};
}

export function uninstallCommand(adapters: ReadonlyMap<string, Adapter>, moduleDirs: ModuleDirs): Command {
	return {
		name: 'uninstall',
		audience: 'person',
		summary: 'Take out what kalfa setup install wrote',
		usage: '[--harness <name>]... [--dry-run]',
		about: "With the last harness it also takes out what the Modules' own steps set up, and kalfa's cache. Your own entries stay, and so does your memory.",
		options: [
			['--harness', 'only from this one; kalfa stays for the others'],
			['--dry-run', 'shows the changes and writes nothing'],
		],
		old: [{ name: 'uninstall' }],
		async run(args, io) {
			const { values } = parseCommandArgs(args, { ...harnessOption, 'dry-run': { type: 'boolean' } });
			const dryRun = values['dry-run'] ?? false;
			const dirs = moduleDirs(io.env);
			const state = readInstallState(io.env);
			const names = harnessesOf(values.harness, adapters, state);
			applyHarnesses(names, adapters, io, () => NOTHING, state, { dryRun, remove: true });
			if (Object.keys(state.harnesses).length) {
				say(io, dryRun ? 'dry run: nothing was written' : `kalfa stays for ${Object.keys(state.harnesses).join(', ')}`);
				if (!dryRun) writeInstallState(io.env, state);
				return 0;
			}
			for (const line of forgetHookNode(io.env, dryRun)) say(io, line);
			const code = applySteps(await machineSteps(new FolderModules(dirs), state.steps), [], dirs, state, io, dryRun);
			// The cache folder holds what is written again on use (event table, usage limits, pinned skills) and the memory shadow log, a trial that ends with kalfa.
			const cache = machineCacheDir(io.env);
			if (existsSync(cache)) {
				say(io, `remove ${cache} (kalfa's cache)`);
				if (!dryRun) rmSync(cache, { recursive: true, force: true });
			}
			if (dryRun) say(io, 'dry run: nothing was written');
			else writeInstallState(io.env, state);
			return code;
		},
	};
}
