import type { Adapter } from '../src/adapters/adapter.ts';
import { type Command, type CommandGroup, commandGroup } from '../src/cli/command.ts';
import type { ModuleBranch } from '../src/cli/module-commands.ts';
import { CAPABILITIES, type Capability } from '../src/core/capabilities.ts';
import { dispatch } from '../src/core/dispatcher.ts';
import { type CoreEvent, type CoreEventName, type HandlerResult, noticesOf } from '../src/core/events.ts';
import { type DispatchContext, type HandlerContext, type ModuleDefinition, moduleSettings } from '../src/core/modules.ts';
import { modulesRoot } from '../src/core/package-root.ts';
import { FolderModules, type Registry } from '../src/core/registry.ts';
import { DEFAULT_SETTINGS, type Settings } from '../src/core/settings.ts';
import type { EventOf } from '../src/module.ts';
import { coreModule, withCore } from '../src/modules/core.ts';
import { tempDir } from './helpers.ts';

/** An Adapter whose payload is `{ cwd, ...fields }` and whose output is the merged result as JSON. */
export const fakeAdapter: Adapter = {
	name: 'fake',
	capabilities: new Set(Object.keys(CAPABILITIES) as Capability[]),
	detect: (env) => env.KALFA_FAKE_HARNESS === '1',
	toEvent(name: CoreEventName, payload: unknown) {
		const p = payload as Record<string, unknown>;
		if (p.skip) return undefined;
		return { harness: 'fake', cwd: '/', name, source: 'startup', prompt: '', command: '', tool: '', ...p } as CoreEvent;
	},
	render(_event, result) {
		return { stdout: JSON.stringify(result), exitCode: result.block.length ? 2 : 0 };
	},
};

export function registry(...modules: ModuleDefinition[]): Map<string, ModuleDefinition> {
	return new Map(modules.map((m) => [m.name, m]));
}

export function handlerContext(modules: string[] | undefined, root = '/repo', plans: string[] = []): HandlerContext {
	return {
		project: { root, file: modules ? { schema: 1, modules, plans, settings: {} } : undefined },
		machine: DEFAULT_SETTINGS,
		settings: {},
		// An empty HOME: with none, the machine paths fall back to the real home folder.
		env: { HOME: tempDir() },
		capabilities: fakeAdapter.capabilities,
	};
}

/** kalfa's own Modules, as their folders have them. */
const own = new FolderModules([modulesRoot({})]);

/** One of kalfa's own Modules, as the core runs it. */
export const ownModule = (name: string): ModuleDefinition => own.get(name)!;

/** The Core and these Modules of kalfa. */
export const withModules = (...names: string[]): Registry => registry(coreModule, ...names.map(ownModule));

/** All of kalfa's own Modules, with the Core. */
export const kalfaModules: Registry = withCore(own);

/** The machine settings with these keys. */
export const machineWith = (settings: Partial<Settings> = {}): Settings => ({ ...DEFAULT_SETTINGS, ...settings });

/** What the Module does with the event here: its handler with its own settings, as the Dispatcher runs it, whether it is on or off. */
export async function raise(name: string, event: CoreEvent, context: DispatchContext & { wake?: HandlerContext['wake'] }): Promise<HandlerResult | undefined> {
	const module = ownModule(name);
	return module.handlers[event.name]?.(event, { ...context, settings: moduleSettings(module, context) });
}

type SessionStartEvent = Omit<EventOf<'session.start'>, 'name' | 'harness'>;

/** What a session start says with these Modules on: their report and what their handlers add. */
export async function sessionStart(event: SessionStartEvent, context: DispatchContext, modules = withModules('planner')): Promise<{ context?: string; notice?: string }> {
	const result = await dispatch({ harness: 'fake', ...event, name: 'session.start' }, modules, context);
	const [texts, notice] = [result.context, noticesOf(result)];
	return { ...(texts.length && { context: texts.join('\n\n') }), ...(notice.length && { notice: notice.join('\n') }) };
}

/** The branch of a Module, as something to run with the words after the Module's name. */
export const branchOf = (branch: ModuleBranch | readonly Command[]): CommandGroup => {
	const { commands, gone } = 'commands' in branch ? branch : { commands: branch, gone: undefined };
	return commandGroup({ name: 'module', commands, ...(gone && { gone }) });
};

/** The settings of one of kalfa's Modules where nobody wrote any. */
export const defaultsOf = <Own>(name: string): Own => moduleSettings<Own>(ownModule(name), { project: undefined, machine: DEFAULT_SETTINGS });
