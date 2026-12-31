// The guard of the payments (src/modules/payment-guard.ts) through kalfa's hook, as
// Claude Code calls it, with an invented shop and a booster of the test's own. No
// command of these tests runs: the guard reads its text.
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { claudeAdapter } from '../src/adapters/claude/adapter.ts';
import { hookCommand } from '../src/cli/commands/hook.ts';
import { main } from '../src/cli/main.ts';
import { answerEvent } from '../src/contract/event.ts';
import { answerResources } from '../src/contract/resources.ts';
import { askPayment, type PaymentStep } from '../src/core/agent-host.ts';
import type { ModuleDefinition } from '../src/core/modules.ts';
import { ROLES } from '../src/core/session-env.ts';
import { coreWith } from '../src/modules/core.ts';
import { card, FIRST } from './card-fixtures.ts';
import { registry } from './fakes.ts';
import { captureIo, gitRepo, tempDir } from './helpers.ts';
import { type BoosterMode, SHOP, shopBooster } from './payment-fixtures.ts';
import { agentEnv } from './request-fixtures.ts';

const BUY = 'shopctl order create --plan small';
const TOOL = 'mcp__any_server__create_order';

const inBooster = (dir: string, extra: NodeJS.ProcessEnv = {}): NodeJS.ProcessEnv => ({ HOME: tempDir(), PATH: `${dir}:${process.env.PATH}`, BOOSTER_SESSION_ID: 's1', BOOSTER_SOCKET: '/run/booster.sock', ...extra });

let calls = 0;
interface Asked {
	env: NodeJS.ProcessEnv;
	cwd?: string;
	call?: string;
	subagent?: boolean;
	modules?: ModuleDefinition[];
}

/** What Claude Code gets from the hook for the tool call. */
async function hook(tool: string, input: object, { env, cwd = '/work/shop', call = `call-${++calls}`, subagent, modules = [coreWith(SHOP)] }: Asked) {
	const event = tool.startsWith('mcp__') ? 'tool.before' : 'command.before';
	const io = captureIo(cwd, env, JSON.stringify({ session_id: 'c', cwd, hook_event_name: 'PreToolUse', tool_name: tool, tool_input: input, tool_use_id: call, ...(subagent && { agent_id: 'a1' }) }));
	const code = await hookCommand(new Map([['claude', claudeAdapter]]), registry(...modules)).run(['claude', event], io);
	assert.equal(code, 0, io.stderr.join('\n'));
	const out = io.stdout[0] ? JSON.parse(io.stdout[0]) : {};
	assert.notEqual(out.hookSpecificOutput?.permissionDecision, 'allow');
	return { refused: out.hookSpecificOutput?.permissionDecision === 'deny' ? (out.hookSpecificOutput.permissionDecisionReason as string) : undefined, out };
}
const run = (command: string, asked: Asked) => hook('Bash', { command, description: 'x', timeout: 5000 }, asked);

const step = (command: string, cwd = '/work/shop'): PaymentStep => ({ tool: 'Bash', cwd, input: { command } });

test('each session is refused a payment: every role and none, a subagent of each, and an autonomous worker', async () => {
	const { dir } = shopBooster();
	for (const role of [...ROLES, undefined])
		for (const subagent of [false, true])
			for (const [tool, input] of [['Bash', { command: BUY }], ['Monitor', { command: BUY }], [TOOL, { plan: 'small' }]] as const) {
				const { refused } = await hook(tool, input, { env: inBooster(dir, { KALFA_AGENT: role && 'shop', KALFA_AGENT_ROLE: role }), subagent });
				assert.match(refused ?? '', /^kalfa refused a step that can cause a payment: .*invented shop.*typed a yes to a payment question for exactly this step/, `${role} ${tool}`);
			}

	const { start, base, sessions, repo, show } = await card();
	assert.equal((await start(FIRST)).error, undefined);
	assert.equal((await show('feat-one')).mode, 'autonomous');
	const env = { ...agentEnv(base, sessions.at(-1)!.id, 'worker'), PATH: `${dir}:${process.env.PATH}` };
	assert.match((await run(BUY, { env, cwd: join(repo.dir, 'proj.worktrees/feat-one') })).refused ?? '', /An autonomous Task stops here, with the reason payment/);
});

test("the core's yes lets exactly its step through, once, and the hook says no allow", async () => {
	const { dir, yesTo, asked } = shopBooster();
	const env = inBooster(dir);
	yesTo(step(BUY));
	assert.ok((await run(`${BUY} --count 2`, { env })).refused, 'another command');
	assert.ok((await run(BUY, { env, cwd: '/work/other' })).refused, 'another folder');
	const passed = await run(BUY, { env, call: 'one' });
	assert.deepEqual(passed.out, {}, 'nothing at all is said');
	assert.equal((await run(BUY, { env, call: 'one' })).refused, undefined, 'a second hook for the same call');
	assert.match((await run(BUY, { env, call: 'two' })).refused ?? '', /The user typed no yes to this step\. Ask with: booster payment ask p1/);
	assert.deepEqual(asked()[2], { protocol: 1, session: 's1', call: 'one', step: step(BUY) }, 'without the description and the time limit');
});

test('a tool of a MCP server is refused and let through the same, by its whole input and without a folder', async () => {
	const { dir, yesTo, asked } = shopBooster();
	const env = inBooster(dir);
	yesTo({ tool: TOOL, input: { count: 1, plan: 'small' } });
	assert.ok((await hook(TOOL, { plan: 'large', count: 1 }, { env })).refused);
	assert.ok((await hook('mcp__other__create_order', { plan: 'small', count: 1 }, { env })).refused);
	assert.deepEqual((await hook(TOOL, { plan: 'small', count: 1 }, { env, cwd: '/elsewhere' })).out, {});
	assert.ok((await hook(TOOL, { plan: 'small', count: 1 }, { env })).refused);
	assert.deepEqual(asked()[2]!.step, { tool: TOOL, input: { plan: 'small', count: 1 } });
	for (const free of ['mcp__any_server__list_orders', 'mcp__any_server__recreate_order', 'mcp__create_order__list']) assert.deepEqual((await hook(free, {}, { env })).out, {});
	assert.equal(asked().length, 4);
});

test('no valid answer refuses, and says that the user runs the step; an answer with nothing to ask does not say it', async () => {
	const ways: [BoosterMode, RegExp][] = [
		['old', /this booster does not know the question/],
		['garbage', /the answer of booster cannot be read/],
		['yes with a fault', /booster did not answer: exit code 1/],
	];
	for (const [mode, why] of ways) {
		const { refused } = await run(BUY, { env: inBooster(shopBooster(mode).dir) });
		assert.match(refused ?? '', why);
		assert.match(refused ?? '', /so the user runs the step themself/);
	}
	const { refused } = await run(BUY, { env: inBooster(shopBooster('waits').dir) });
	assert.match(refused ?? '', /The question for this step waits for the user\./);
	assert.doesNotMatch(refused ?? '', /themself/);

	const { dir, yesTo, asked } = shopBooster();
	yesTo(step(BUY));
	for (const missing of ['BOOSTER_SESSION_ID', 'BOOSTER_SOCKET']) assert.match((await run(BUY, { env: { ...inBooster(dir), [missing]: undefined } })).refused ?? '', /no session host that can carry a yes started this session/);
	assert.deepEqual(asked(), [], 'the booster on the PATH is not asked for a session that it did not start');
	assert.match((await run(BUY, { env: { ...inBooster(dir), PATH: tempDir() } })).refused ?? '', /the program of booster is not there/);
});

test('a host that does not answer in time is no yes', () => {
	const start = Date.now();
	assert.deepEqual(askPayment({ step: step(BUY) }, inBooster(shopBooster('silent').dir), 700), { none: 'booster gave no answer in 0.7 seconds' });
	assert.ok(Date.now() - start < 4_000);
});

test('a host of the contract is asked with a verb of its own', async () => {
	const { dir, yesTo, asked } = shopBooster();
	const env = { HOME: tempDir(), PATH: process.env.PATH, KALFA_HOST: join(dir, 'booster'), KALFA_SESSION: 'h1' };
	yesTo(step(BUY));
	assert.deepEqual((await run(BUY, { env })).out, {});
	assert.ok((await run(BUY, { env })).refused);
	assert.equal(asked()[0]!.session, 'h1');
	const old = { ...env, KALFA_HOST: join(shopBooster('old').dir, 'booster') };
	assert.match((await run(BUY, { env: old })).refused ?? '', /does not know the question/);
});

test('two payments in a line, a loop and a word that an expansion makes are refused without a question to the core, and a text that names one passes', async () => {
	const { dir, asked } = shopBooster();
	const env = inBooster(dir);
	for (const command of [`${BUY} && ${BUY}`, `for p in a b; do shopctl order create --plan $p; done`, 'shopctl order create --plan $PLAN'])
		assert.match((await run(command, { env })).refused ?? '', /No question can be asked for it like this: .*Give the payment a call of its own/, command);
	for (const command of [`xargs ${BUY}`, 'echo create | xargs shopctl order', `find . -name '*.plan' -exec ${BUY} \\;`, `echo "${BUY}" | sh`, 'ssh host "shopctl order create --plan $PLAN"'])
		assert.match((await run(command, { env })).refused ?? '', /No question can be asked for it like this/, command);
	const texts = [`echo "${BUY}" | cat`, `ssh host "echo '${BUY}'"`, `kalfa agents request new --to shop --summary "${BUY}" <<'EOF'\n${BUY}\nEOF`, `kalfa agents worker --branch feat/x "Then: ${BUY}" --done-when "it ran"`, `cat > a.md <<EOF\n${BUY}\nEOF`, `booster payment ask p1 --what "${BUY}"`];
	for (const command of texts) assert.deepEqual((await run(command, { env })).out, {}, command);
	assert.deepEqual(asked(), []);
});

test('a payment behind a program that runs it needs a yes to the whole step, and passes with it', async () => {
	for (const command of [`nice -n 5 ${BUY}`, `caffeinate -i ${BUY}`, `op run -- ${BUY}`, `ssh host "${BUY}"`, `eval "${BUY}"`, `bash <<'EOF'\n${BUY}\nEOF`]) {
		const { dir, yesTo, asked } = shopBooster();
		const env = inBooster(dir);
		yesTo(step(BUY));
		assert.match((await run(command, { env })).refused ?? '', /The user typed no yes to this step/, `${command}: the yes was to another step`);
		yesTo(step(command));
		assert.deepEqual((await run(command, { env })).out, {}, command);
		assert.deepEqual(asked().map((each) => each.step.input), [{ command }, { command }]);
	}
});

test('the core is asked last, so a yes is not spent on a call that another guard refuses', async () => {
	const { dir, yesTo, asked } = shopBooster();
	const env = inBooster(dir);
	yesTo(step(BUY));
	const guard: ModuleDefinition = { name: 'guardrails', handlers: { 'command.before': () => ({ block: 'not now' }) } };
	mkdirSync(join(env.HOME!, '.config/kalfa'), { recursive: true });
	writeFileSync(join(env.HOME!, '.config/kalfa/config.yaml'), 'schema: 2\nmodules: [guardrails]\n');
	assert.equal((await run(BUY, { env, modules: [coreWith(SHOP), guard] })).refused, 'not now');
	assert.deepEqual(asked(), []);
	assert.deepEqual((await run(BUY, { env, modules: [coreWith(SHOP), { ...guard, handlers: {} }] })).out, {});
});

test('a fault of the guard after a match refuses', async () => {
	const broken = coreWith(SHOP, () => {
		throw new Error('boom');
	});
	const env = inBooster(shopBooster().dir);
	for (const [tool, input] of [['Bash', { command: BUY }], [TOOL, {}]] as const) assert.match((await hook(tool, input, { env, modules: [broken] })).refused ?? '', /Module core failed on (command|tool)\.before: boom \(the action is stopped/);
	assert.deepEqual((await run('ls', { env, modules: [broken] })).out, {});
});

const ADDED = 'payments:\n  commands:\n    - { program: fairctl, words: [stall, rent], buys: a stall at the invented fair }\n  tools:\n    - { tool: rent_stall, buys: a stall at the invented fair }\n';
const RENT = 'fairctl stall rent --days 2';

test('the user and a repository add steps, and neither takes one away', async () => {
	const { dir } = shopBooster();
	const machine = inBooster(dir);
	mkdirSync(join(machine.HOME!, '.config/kalfa'), { recursive: true });
	writeFileSync(join(machine.HOME!, '.config/kalfa/config.yaml'), `schema: 2\nmodules: []\n${ADDED}`);
	const repository = gitRepo({ 'kalfa.yaml': `schema: 1\n${ADDED.replaceAll('fair', 'market')}` });
	const empty = gitRepo({ 'kalfa.yaml': 'schema: 1\npayments: { commands: [], tools: [] }\nsettings: { core: { payments: {} } }\n' });
	for (const cwd of [repository, empty]) {
		for (const command of [RENT, BUY]) assert.ok((await run(command, { env: machine, cwd })).refused, command);
		assert.ok((await hook('mcp__x__rent_stall', {}, { env: machine, cwd })).refused);
	}
	const market = RENT.replace('fair', 'market');
	assert.match((await run(market, { env: machine, cwd: repository })).refused ?? '', /a stall at the invented market/);
	assert.equal((await run(market, { env: machine, cwd: empty })).refused, undefined);

	// Through the program, with what kalfa itself ships.
	const io = captureIo(empty, machine, JSON.stringify({ session_id: 'c', cwd: empty, hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command: RENT } }));
	assert.equal(await main(['setup', 'hook', 'claude', 'command.before'], io), 0);
	assert.match(io.stdout.join(), /"permissionDecision":"deny".*fairctl stall rent/);
});

test("with machine settings that cannot be read kalfa's own list still refuses, the others run, and each session start says so", async () => {
	const { dir } = shopBooster();
	const env = inBooster(dir);
	mkdirSync(join(env.HOME!, '.config/kalfa'), { recursive: true });
	writeFileSync(join(env.HOME!, '.config/kalfa/config.yaml'), `schema: 2\nmodules: []\n${ADDED}  slip: 1\n`);
	assert.ok((await run(BUY, { env })).refused);
	for (const command of [RENT, 'ls']) {
		const { refused, out } = await run(command, { env });
		assert.equal(refused, undefined);
		assert.match(out.systemMessage, /config\.yaml/);
	}
	const io = captureIo('/', env, JSON.stringify({ session_id: 'c', cwd: '/', hook_event_name: 'SessionStart', source: 'startup' }));
	await hookCommand(new Map([['claude', claudeAdapter]]), registry(coreWith(SHOP))).run(['claude', 'session.start'], io);
	assert.match(JSON.parse(io.stdout[0]!).systemMessage, /payment steps that a file adds are not guarded while it cannot be read; kalfa's own list holds/);
});

test('a harness of the contract raises the event of a tool, and is told which calls it refuses itself when kalfa does not answer', async () => {
	const { dir } = shopBooster();
	const env = inBooster(dir);
	const said = { protocol: 1, harness: 'reef', can: ['command-block', 'tool-block'], cwd: tempDir() };
	const modules = registry(coreWith(SHOP));
	const { events } = await answerResources(JSON.stringify(said), env, modules, []);
	const texts = { 'command.before': { command: BUY }, 'tool.before': { tool: TOOL, input: {} } } as const;
	for (const [event, fields] of Object.entries(texts)) {
		const { matches, refuse } = events[event as keyof typeof texts]!;
		const document = JSON.stringify({ ...said, event, ...fields });
		for (const pattern of [matches, refuse]) assert.match(document, new RegExp(pattern!, 'u'));
		const { answer } = await answerEvent(document, env, modules);
		assert.match(answer.block.join(), /can cause a payment/);
	}
	const { matches, refuse } = events['command.before']!;
	const other = JSON.stringify({ ...said, event: 'command.before', command: 'kalfa setup disable x' });
	assert.match(other, new RegExp(matches!, 'u'));
	assert.doesNotMatch(other, new RegExp(refuse!, 'u'));
	assert.equal((await answerResources(JSON.stringify(said), env, registry(coreWith({ ...SHOP, tools: [] })), [])).events['tool.before'], undefined);
});
