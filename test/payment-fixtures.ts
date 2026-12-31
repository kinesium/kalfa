// An invented shop for the tests of the payment guard: its commands, its web
// address and its tool are no real ones, and nothing runs them.
import { chmodSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { PaymentStep } from '../src/core/agent-host.ts';
import { paymentSteps } from '../src/core/payments/steps.ts';
import { tempDir } from './helpers.ts';

const buys = 'an order at the invented shop';

export const SHOP = paymentSteps.parse({
	commands: [
		{ program: 'shopctl', words: ['order', 'create'], buys },
		{ program: 'shopctl', words: ['renew'], flags: ['--apply'], buys },
		{ program: 'shopctl', words: ['put', 'goods/large'], buys },
		{ program: 'shopctl', words: ['send'], flags: ['--to=buyer'], unless: ['--dry-run'], buys },
		{ program: 'buyall', buys },
	],
	requests: [
		{ url: 'api.shop.example/v1/orders', buys },
		{ url: 'api.shop.example/v1/orders/*/pay', buys },
	],
	tools: [{ tool: 'create_order', buys }],
});

/**
 * A booster of a test's own, on a PATH of its own: `payment take` as its core answers it. A yes to a step is there once,
 * and the same call that asks again gets the same answer.
 */
const BOOSTER = `#!${process.execPath}
const { appendFileSync, readFileSync, writeFileSync } = require('node:fs');
const state = __dirname + '/state.json';
const text = readFileSync(0, 'utf8');
appendFileSync(__dirname + '/asked.jsonl', text + '\\n');
const args = process.argv.slice(2).join(' ');
const { mode, yes, spent } = JSON.parse(readFileSync(state, 'utf8'));
const ordered = (value) => (Array.isArray(value) ? value.map(ordered) : value && typeof value === 'object' ? Object.fromEntries(Object.keys(value).sort().map((key) => [key, ordered(value[key])])) : value);
const same = (a, b) => JSON.stringify(ordered(a)) === JSON.stringify(ordered(b));
const say = (answer) => process.stdout.write(JSON.stringify(answer));
if (args !== 'payment take' && args !== 'kalfa payment') { console.error('unknown command: ' + args); process.exit(2); }
if (mode === 'old') { console.error('unknown command: payment'); process.exit(2); }
else if (mode === 'silent') setInterval(() => {}, 1000);
else if (mode === 'garbage') process.stdout.write('yes');
else if (mode === 'yes with a fault') { say({ allowed: true }); process.exitCode = 1; }
else if (mode === 'waits') say({ allowed: false, why: 'The question for this step waits for the user.' });
else {
	const { session, call, step } = JSON.parse(text);
	if (session !== process.env.BOOSTER_SESSION_ID && session !== process.env.KALFA_SESSION) { console.error('no such session'); process.exit(1); }
	if (yes && same(step, yes) && (!spent || spent === call)) { writeFileSync(state, JSON.stringify({ mode, yes, spent: call })); say({ allowed: true }); }
	else say({ allowed: false, why: 'The user typed no yes to this step.', ask: 'Ask with: booster payment ask p1 --what … --from … --amount … --repeats …' });
}
`;

export type BoosterMode = 'answers' | 'old' | 'silent' | 'garbage' | 'yes with a fault' | 'waits';

export function shopBooster(mode: BoosterMode = 'answers') {
	const dir = tempDir();
	const set = (yes?: PaymentStep, as: BoosterMode = mode) => writeFileSync(join(dir, 'state.json'), JSON.stringify({ mode: as, yes }));
	set();
	writeFileSync(join(dir, 'booster'), BOOSTER);
	chmodSync(join(dir, 'booster'), 0o755);
	const asked = join(dir, 'asked.jsonl');
	return {
		dir,
		/** The user types a yes to the question for the step. */
		yesTo: (step: PaymentStep) => set(step),
		/** The questions that came. */
		asked: (): { protocol: number; session: string; call?: string; step: PaymentStep }[] => (existsSync(asked) ? readFileSync(asked, 'utf8').trim().split('\n').map((line) => JSON.parse(line)) : []),
	};
}
