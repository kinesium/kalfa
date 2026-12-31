// The Core's own handlers, which run whatever Modules are on: the refusal of
// the user's commands in an agent's shell (operators-commands.ts), and that of a
// step that can cause a payment (payment-guard.ts).
import type { EventOf } from '../module.ts';
import type { askPayment } from '../core/agent-host.ts';
import type { ModuleDefinition } from '../core/modules.ts';
import { CORE_MODULE } from '../core/modules.ts';
import { OWN_STEPS } from '../core/payments/own-steps.ts';
import type { PaymentSteps } from '../core/payments/steps.ts';
import type { Registry } from '../core/registry.ts';
import { OPERATORS_COMMANDS_FILTER, refuseOperatorsCommands } from './operators-commands.ts';
import { paymentGuard } from './payment-guard.ts';

const UNGUARDED = "kalfa: the payment steps that a file adds are not guarded while it cannot be read; kalfa's own list holds";

/** The Core with the steps `payments` as kalfa's own list. */
export function coreWith(payments: PaymentSteps, ask?: typeof askPayment): ModuleDefinition {
	const guard = paymentGuard(payments, ask);
	return {
		name: CORE_MODULE,
		filters: { 'command.before': OPERATORS_COMMANDS_FILTER },
		stops: guard.filters,
		failClosed: ['command.before', 'tool.before'],
		handlers: {
			// kalfa starts at each session start, also with no Module on: the event tables are written again then (src/cli/commands/hook.ts).
			'session.start': (event, { unreadable }) => (unreadable && !event.subagent ? { notice: UNGUARDED } : undefined),
			'command.before': (event, context) => refuseOperatorsCommands(event, context) ?? guard.command(event as EventOf<'command.before'>, context),
			'tool.before': (event, context) => guard.tool(event as EventOf<'tool.before'>, context),
		},
	};
}

export const coreModule = coreWith(OWN_STEPS);

/** The Modules of `registry`, and the Core. */
export const withCore = (registry: Registry): Registry => ({
	get: (name) => (name === CORE_MODULE ? coreModule : registry.get(name)),
	has: (name) => name === CORE_MODULE || registry.has(name),
	keys: () => registry.keys(),
});
