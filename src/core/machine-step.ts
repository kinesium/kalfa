// A Module's own part of `kalfa setup install` / `uninstall` (src/module.ts):
// something on the machine outside the harnesses' user settings, such as the
// herdr Module's Herdr plugin. Install runs the step of each machine Module that
// is on; uninstall runs every step, because a Module switched off after the
// install still left its part behind. The entries that a step asks for in the
// environment of the agent's commands (the guardrails Module's git hooks folder)
// go into each harness's user settings with the rest, and to a harness that
// speaks the contract with its resources.
import type { MachineStep } from '../module.ts';

export type { MachineStep, MachineStepContext } from '../module.ts';

/** One step made of several: install runs them in order, uninstall in reverse order. */
export function machineStepOf(...steps: MachineStep[]): MachineStep {
	return {
		install: (context) => steps.flatMap((step) => step.install(context)),
		uninstall: (context) => [...steps].reverse().flatMap((step) => step.uninstall(context)),
		agentEnv: (context) => Object.assign({}, ...steps.map((step) => step.agentEnv?.(context) ?? {})),
	};
}
