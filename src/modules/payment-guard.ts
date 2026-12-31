// The guard of the payments (docs/adr/0010-payment-guard.md): a tool call that can
// cause a payment, by the list of core/payments, is refused in every session,
// whatever its role, a subagent's too. One thing lets it through: the host of the
// session says that the user typed a yes to the question for exactly this step.
// The guard never reads that yes from the talk, a card, a mark or a file, which an
// agent can write. It gives no allow, so the harness still judges the step.
//
// It is the Core's, because a Module can be off. A fault after a match refuses:
// `failClosed` for one in here, and `stops` for a Node that does not get here.
import { homedir } from 'node:os';
import { askPayment, type PaymentAnswer, type PaymentStep } from '../core/agent-host.ts';
import type { EventOf, HandlerResult } from '../core/events.ts';
import type { DispatchContext, GateContext } from '../core/modules.ts';
import { commandFilters, mayPay, toolFilters } from '../core/payments/filter.ts';
import { type Payment, paymentIn } from '../core/payments/line.ts';
import { joinSteps, type PaymentSteps } from '../core/payments/steps.ts';

type Ask = typeof askPayment;

/** What the refusal says for each answer of the host: how to ask, that there is nothing to ask now, or that nobody can carry the yes. */
function wayOn(answer: Exclude<PaymentAnswer, { allowed: true }>): string {
	if ('none' in answer) return `Nobody can carry that yes here (${answer.none}), so the user runs the step themself: tell them the step, what it buys, from whom, the amount and whether it repeats.`;
	return [answer.why, answer.ask].filter(Boolean).join(' ');
}

function refusal({ name, buys }: Pick<Payment, 'name' | 'buys'>, way: string): string {
	return [
		`kalfa refused a step that can cause a payment: ${name} (${buys}). It runs only after the user typed a yes to a payment question for exactly this step.`,
		way,
		'That question names what is bought, from whom, the amount, whether it repeats, and the exact step. No other yes counts: not a general one, not one that somebody passed on, not a card in Ready, not the mark autonomous. An autonomous Task stops here, with the reason payment. Do not try another way.',
	]
		.filter(Boolean)
		.join(' ');
}

const unaskable = (why: string): string => `No question can be asked for it like this: ${why}. Give the payment a call of its own, with nothing before it but \`cd <folder> &&\` and with its values written out. A secret is never written out: it stays in a variable before the program or in a header, else the user runs the step themself.`;

/** The guard with kalfa's own steps `own`; the machine settings and the project file add to them. */
export function paymentGuard(own: PaymentSteps, ask: Ask = askPayment) {
	const stepsHere = ({ machine, project }: GateContext): PaymentSteps => joinSteps(own, machine.payments, project?.file?.payments);
	const lastly = (payment: Pick<Payment, 'name' | 'buys'>, step: PaymentStep, call: string | undefined, { env }: DispatchContext): HandlerResult => ({
		lastly: () => {
			const answer = ask({ call, step }, env);
			return 'allowed' in answer && answer.allowed ? undefined : refusal(payment, wayOn(answer));
		},
	});
	return {
		command(event: EventOf<'command.before'>, context: DispatchContext): HandlerResult | undefined {
			const { command, cwd, tool = 'shell', call } = event;
			const steps = stepsHere(context);
			// Without a match nothing in here can stop the command, not even a fault.
			const payment = mayPay(command, steps) ? paymentIn(command, cwd, context.env.HOME || homedir(), steps) : undefined;
			if (!payment) return undefined;
			if (payment.unaskable) return { block: refusal(payment, unaskable(payment.unaskable)) };
			return lastly(payment, { tool, cwd, input: { command } }, call, context);
		},
		tool({ tool, input, call }: EventOf<'tool.before'>, context: DispatchContext): HandlerResult | undefined {
			const step = stepsHere(context).tools.find((each) => tool.startsWith('mcp__') && tool.endsWith(`__${each.tool}`));
			return step && lastly({ name: tool, buys: step.buys }, { tool, input }, call, context);
		},
		filters: {
			'command.before': (context: GateContext | undefined) => commandFilters(context ? stepsHere(context) : own),
			'tool.before': (context: GateContext | undefined) => toolFilters(context ? stepsHere(context) : own),
		},
	};
}
