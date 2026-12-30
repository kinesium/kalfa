// The settings of one Module here, for its commands and for code of it that no
// event runs: its handlers get them with the event (dispatcher.ts).
import { type GateContext, moduleSettings } from './modules.ts';
import { loadProject } from './project.ts';
import { registryOf } from './registry.ts';
import { loadSettings } from './settings.ts';

/** The settings of the Module `name` with the project and the machine settings of `context`. */
export function ownSettings<Own>(name: string, context: GateContext, env: NodeJS.ProcessEnv): Own {
	const module = registryOf(env).get(name);
	if (!module) throw new Error(`no Module '${name}' in the Module folders`);
	return moduleSettings<Own>(module, context);
}

/** Those of the folder `cwd`, as a command there sees them. */
export const settingsIn = <Own>(name: string, { cwd, env }: { cwd: string; env: NodeJS.ProcessEnv }): Own => ownSettings(name, { project: loadProject(cwd), machine: loadSettings(env) }, env);
