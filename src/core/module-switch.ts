// Turning a Module on or off for the machine (ADR 0008). One that is turned on
// brings the Modules it requires, and one that is turned off takes those that
// require it along. The first change on a machine where nobody chose yet writes
// down the Modules that kalfa recommended until then.
import type { Document } from 'yaml';
import { machineModules, requiring, withRequired } from './listed-modules.ts';
import type { Registry } from './registry.ts';
import { DEFAULT_SETTINGS } from './settings.ts';
import { setModules } from './settings-edit.ts';

/** The Modules `names` with `name` turned on. */
export const withOn = (names: readonly string[], name: string, registry: Registry): string[] => withRequired([...names, name], registry);

/** The Modules `names` with `name` turned off. */
export function withOff(names: readonly string[], name: string, registry: Registry): string[] {
	const gone = [name, ...requiring(names, name, registry)];
	return names.filter((each) => !gone.includes(each));
}

type Change = (names: readonly string[], name: string, registry: Registry) => string[];

/** What a change of the settings does (settings-edit.ts) to turn a Module on or off. */
const switching = (change: Change) => (settings: Document, name: string, registry: Registry, env: NodeJS.ProcessEnv): void => {
	const { modules } = settings.toJS() as { modules?: string[] };
	setModules(settings, change(machineModules({ ...DEFAULT_SETTINGS, modules }, registry, env), name, registry));
};

export const turnOn = switching(withOn);
export const turnOff = switching(withOff);
