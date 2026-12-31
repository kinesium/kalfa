// The contract (ADR 0008, docs/contract.md): a harness that has no Adapter asks
// kalfa for its resources and hands in its events, and the extension for pi does
// so with a pi that this test stands in for.
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import pi from '../integrations/pi/kalfa.ts';
import { main } from '../src/cli/main.ts';
import { typedMark } from '../src/core/typed-prompt.ts';
import { toJavaScript } from '../src/contract/pattern.ts';
import { agentHostOf, endSession, hostWithin } from '../src/core/agent-host.ts';
import { hostSessionOf } from '../src/core/host-session.ts';
import { kalfaModules, ownModule } from './fakes.ts';
import { captureIo, gitRepo, SENDER_LINES, tempDir } from './helpers.ts';

const SAID = { protocol: 1, harness: 'reef', can: ['context-injection', 'command-block', 'skills', 'compaction'], does: ['context-renewal', 'usage'] };

function machine(modules = '[planner, rules, memory, guardrails, meter]') {
	const env: NodeJS.ProcessEnv & { HOME: string } = { HOME: tempDir(), PATH: process.env.PATH };
	mkdirSync(join(env.HOME, '.config/kalfa'), { recursive: true });
	writeFileSync(join(env.HOME, '.config/kalfa/config.yaml'), `schema: 2\nmodules: ${modules}\n`);
	const cwd = gitRepo({ '.gitignore': '.kalfa/\n' });
	const kalfa = async (args: string[], stdin = '', more: NodeJS.ProcessEnv = {}) => {
		const io = captureIo(cwd, { ...env, ...more }, stdin);
		const code = await main(args, io);
		return { code, out: io.stdout.join('\n'), err: io.stderr.join('\n') };
	};
	const ask = async (command: 'event' | 'resources', document: object = {}) => {
		const { code, out } = await kalfa(['setup', command], JSON.stringify({ ...SAID, cwd, sessionId: 's1', ...document }));
		return { code, ...JSON.parse(out) };
	};
	return { env, cwd, kalfa, ask };
}

test('the resources are those of the Modules that are on, without one whose duties the harness has itself', async () => {
	const { env, cwd, ask, kalfa } = machine();
	await kalfa(['rules', 'add', '--layer', 'personal', '--summary', 'Count the eggs', '--skill', 'Use when you count eggs', '--id', 'count-eggs'], 'Twice.');
	const { modules, events, skills, commands, env: variables, watch, notice } = await ask('resources');
	assert.deepEqual(modules.map(({ name }: { name: string }) => name), ['planner', 'rules', 'memory', 'guardrails']);
	assert.deepEqual(Object.keys(events), ['session.start', 'command.before', 'compact.before', 'compact.after']);
	for (const command of ['kalfa setup enable x', 'git push --no-verify']) assert.match(JSON.stringify({ command }), new RegExp(events['command.before'].matches, 'u'));
	assert.doesNotMatch(JSON.stringify({ command: 'ls' }), new RegExp(events['command.before'].matches, 'u'));
	assert.deepEqual(skills.filter(({ module }: { module?: string }) => !module).map(({ name, description }: Record<string, string>) => [name, description]), [['count-eggs', 'Use when you count eggs']]);
	for (const { dir } of skills) assert.ok(existsSync(join(dir, 'SKILL.md')));
	assert.ok(commands.ask.includes('git clean *'));
	assert.deepEqual([variables.KALFA_HARNESS, variables.KALFA_HARNESS_SESSION, variables.GIT_CONFIG_KEY_0], ['reef', 's1', 'core.hooksPath']);
	assert.deepEqual(watch, [join(env.HOME, '.config/kalfa/config.yaml')]);
	assert.match(notice.join(), /guardrails is not set up on this machine; run kalfa setup install --harness reef/);
	assert.equal(existsSync(join(cwd, '.claude')), false);

	const other = await ask('resources', { does: [] });
	assert.ok(other.modules.some(({ name }: { name: string }) => name === 'meter') && other.events['tool.after'], 'no duty: the meter is on');
});

test('what a main session alone is refused is in the resources of a main session alone, and pi raises it for a change of a file', async () => {
	const { kalfa, cwd, env } = machine('[planner, agents]');
	const bin = tempDir();
	writeFileSync(join(bin, 'booster'), '#!/bin/sh\necho "[]"\n', { mode: 0o755 });
	const session = (role?: string): NodeJS.ProcessEnv => ({ KALFA_AGENT_ROLE: role, BOOSTER_SESSION_ID: 's1', BOOSTER_SOCKET: '/s', PATH: `${bin}:${process.env.PATH}` });
	const events = async (role?: string) => JSON.parse((await kalfa(['setup', 'resources'], JSON.stringify({ ...SAID, cwd }), session(role))).out).events;
	const [main, worker] = [await events('main'), await events('worker')];
	assert.deepEqual(main['file.before'], { matches: '(?:.)' });
	assert.equal(worker['file.before'], undefined);
	assert.deepEqual([main['question.before'], worker['question.before']], [undefined, { matches: '(?:.)' }], 'only work that a session started can be a part');
	for (const [conditions, isRaised] of [[main, true], [worker, false]] as const) assert.equal(new RegExp(conditions['command.before'].matches, 'u').test('{"command":"git push"}'), isRaised);
	const { out } = await kalfa(['setup', 'event'], JSON.stringify({ ...SAID, cwd, event: 'file.before', path: 'a.ts', tool: 'edit' }), session('main'));
	assert.match(JSON.parse(out).error, /path: an absolute path/);

	const raised: Record<string, string>[] = [];
	const program = join(tempDir(), 'kalfa');
	const log = join(bin, 'asked');
	writeFileSync(program, `#!/bin/sh\nif [ "$2" = resources ]; then cat > /dev/null; echo '{"events":{"file.before":{"matches":"(?:.)"}},"skills":[],"commands":{"ask":[],"deny":[]},"env":{},"notice":[]}'; else cat >> '${log}'; echo >> '${log}'; echo '{"context":[],"block":["give it away"],"stop":[],"notice":[],"wake":[]}'; fi\n`, { mode: 0o755 });
	const handlers = new Map<string, (event: object, context: object) => unknown>();
	const before = { ...process.env };
	Object.assign(process.env, { KALFA_BIN: program, PI_CODING_AGENT_DIR: join(env.HOME, '.pi/agent') });
	try {
		pi({ on: (name, handler) => void handlers.set(name, handler as never), sendMessage: () => {} });
		const context = { cwd, hasUI: false, ui: {}, sessionManager: { getSessionId: () => 'p1', getSessionFile: () => undefined } };
		const call = (toolName: string, path: string) => handlers.get('tool_call')!({ toolName, input: { path } }, context);
		await handlers.get('session_start')!({ reason: 'startup' }, context);
		writeFileSync(log, '');
		assert.deepEqual(await call('edit', 'src/a.ts'), { block: true, reason: 'give it away' });
		assert.deepEqual(await call('write', '~/a.ts'), { block: true, reason: 'give it away' });
		assert.equal(await call('write', join(env.HOME, '.pi/agent/plan.md')), undefined, 'the folder of pi itself');
		assert.equal(await call('read', 'src/a.ts'), undefined);
		raised.push(...readFileSync(log, 'utf8').trim().split('\n').map((line) => JSON.parse(line)));
		assert.deepEqual(raised.map(({ event, path, tool }) => [event, path, tool]), [['file.before', join(cwd, 'src/a.ts'), 'edit'], ['file.before', join(homedir(), 'a.ts'), 'write']]);
	} finally {
		for (const name of Object.keys(process.env)) if (!(name in before)) delete process.env[name];
		Object.assign(process.env, before);
	}
});

test('an event is answered with what the Modules say, and a command of the agent later belongs to its session', async () => {
	const { ask, kalfa, env } = machine();
	await kalfa(['rules', 'add', '--layer', 'personal', '--summary', 'Keep each line short']);
	const start = await ask('event', { event: 'session.start', source: 'startup' });
	assert.match(start.context.join('\n'), /Rules of the Personal layer \(its Rule pack\):\n- Keep each line short/);
	assert.doesNotMatch(start.notice.join('\n'), /setup install writes them/, 'the report is the place of the rules here, and no fault');
	assert.match((await ask('event', { event: 'command.before', command: 'git push --no-verify' })).block.join(), /kalfa guardrails refused/);

	const inSession = { KALFA_HARNESS: 'reef', KALFA_HARNESS_SESSION: 's1' };
	assert.equal((await kalfa(['planner', 'task', 'start', 'Build the wall', '--done-when', 'it stands', '--task', 'wall'], '', inSession)).code, 0);
	assert.equal((await kalfa(['planner', 'section', 'close', 'first', '--task', 'wall'], '**Done:** a\n**Next:** the gate.\n', inSession)).code, 0);
	assert.ok(existsSync(join(env.HOME, '.cache/kalfa/harnesses/reef.json')));
	assert.match((await kalfa(['--help'], '', inSession)).out, /defer add .*\(agent\)/, 'the help of an agent');
});

test('the words of a compaction, and the wake that a Module asks for', async () => {
	const { ask, kalfa } = machine();
	await kalfa(['planner', 'task', 'start', 'Build the wall', '--done-when', 'it stands'], '', { KALFA_HARNESS: 'reef', KALFA_HARNESS_SESSION: 's1' });
	await kalfa(['setup', 'event']);
	const { wake, notice } = await ask('event', { event: 'session.start', source: 'clear' });
	assert.deepEqual(wake, ['prompt.submit']);
	assert.match(notice.join('\n'), /Task build-the-wall: Build the wall[^]*Type "continue"/);
	assert.doesNotMatch((await ask('event', { event: 'session.start', source: 'clear', does: [...SAID.does, 'work-view'] })).notice.join('\n'), /Build the wall/, 'one that shows the Tasks itself');
	assert.match((await ask('event', { event: 'prompt.submit', prompt: 'continue' })).context.join('\n'), /Build the wall/);
	assert.match((await ask('event', { event: 'compact.before', trigger: 'auto' })).context.join('\n'), /- Goal: Build the wall\n- Done when: it stands/);
	assert.match((await ask('event', { event: 'compact.after', trigger: 'auto', summary: 'Half of it stands.' })).notice.join('\n'), /saved \(auto compaction\)/);
	assert.match((await ask('event', { event: 'compact.before', trigger: 'handoff' })).context.join('\n'), /- Goal: Build the wall[^]*First bring the live part of its record up to date/);
	assert.deepEqual((await ask('event', { event: 'compact.after', trigger: 'handoff', summary: 'It stands but for the gate.' })).notice, []);
	const brief = async (session: string) => (await kalfa(['planner', 'task', 'show', '--brief', '--task', 'build-the-wall'], '', { KALFA_HARNESS: 'reef', KALFA_HARNESS_SESSION: session })).out;
	assert.doesNotMatch(await brief('s1'), /Last handoff/, 'the session said it itself');
	assert.match(readFileSync(/^Last handoff: (\S+\.md); read it/m.exec(await brief('s2'))![1]!, 'utf8'), /It stands but for the gate/);
});

test('what kalfa cannot read is refused in a document, and the check says so until it comes right', async () => {
	const { ask, kalfa } = machine();
	for (const [document, says] of [
		[{ event: 'session.start' }, /the event session\.start: source: /],
		[{ event: 'nap' }, /the event: event: /],
		[{ event: 'turn.end', cwd: 'here' }, /cwd: an absolute path/],
		[{ event: 'turn.end', protocol: 9 }, /speaks protocol 9, and this kalfa 1: update kalfa/],
	] as const) {
		const { code, error } = await ask('event', document);
		assert.equal(code, 1);
		assert.match(error, says);
	}
	const check = async () => await kalfa(['setup', 'check', 'reef']);
	assert.match((await check()).out, /something is missing[^]*never +session\.start[^]*Refused at .*protocol 9/);
	await ask('resources', { can: [...SAID.can, 'telepathy'] });
	for (const fields of [{ event: 'session.start', source: 'startup' }, { event: 'command.before', command: 'ls' }, { event: 'compact.before', trigger: 'auto' }, { event: 'compact.after', trigger: 'auto', summary: 'x' }]) await ask('event', { ...fields, can: [...SAID.can, 'telepathy'] });
	const { out } = await check();
	assert.match(out, /asked +prompt\.submit[^]*unused +tool\.after[^]*Words that this kalfa does not know: telepathy/);
	assert.match((await kalfa(['setup', 'check', 'nobody'])).err, /nobody has asked kalfa nothing on this machine/);
});

test('a prompt that the user typed marks this machine as the one in use, and one of a host does not', async () => {
	const { env, ask } = machine('[planner]');
	const mark = typedMark(env);
	mkdirSync(join(mark, '..'), { recursive: true });
	writeFileSync(mark, '');
	const typed = async (fields: object) => {
		utimesSync(mark, 1, 1);
		await ask('event', { event: 'prompt.submit', ...fields });
		return statSync(mark).mtimeMs > 1000;
	};
	assert.deepEqual([await typed({ prompt: 'go on' }), await typed({ prompt: 'go on', typed: false }), await typed({ prompt: 'kalfa worker: do it' })], [true, false, false]);
	for (const line of SENDER_LINES) assert.deepEqual([await typed({ prompt: `go on\n\n${line}` }), await typed({ prompt: `go on\n\n${line}\n\nand merge it` })], [false, true], line);
});

test('each filter of a Module works in JavaScript as it does in the shim', () => {
	for (const name of kalfaModules.keys()) for (const filter of Object.values(ownModule(name).filters ?? {})) assert.doesNotThrow(() => new RegExp(toJavaScript(filter), 'u'), `${name}: ${filter}`);
	for (const [pattern, yes, no] of [['^[^]a]+$', 'bc', 'b]'], ['a[[:space:]]b', 'a b', 'ab'], ['([^[:alnum:]]|\\\\[nrt])+x', '\\nx', 'éx'], ['\\"q\\-', '"q-', 'q']] as const) {
		const regex = new RegExp(toJavaScript(pattern), 'u');
		assert.deepEqual([regex.test(yes), regex.test(no)], [true, false], pattern);
	}
});

test('the extension for pi loads what is on, keeps the report in the system prompt, and refuses and asks', async () => {
	const { env, cwd, kalfa } = machine();
	await kalfa(['rules', 'add', '--layer', 'personal', '--summary', 'Keep each line short']);
	const handlers = new Map<string, (event: object, context: object) => unknown>();
	const program = join(tempDir(), 'kalfa');
	writeFileSync(program, `#!/bin/sh\nexec "${process.execPath}" "${join(import.meta.dirname, '../src/cli/bin.ts')}" "$@"\n`, { mode: 0o755 });
	const before = { ...process.env };
	Object.assign(process.env, env, { KALFA_BIN: program });
	try {
		pi({ on: (name, handler) => void handlers.set(name, handler as never), sendMessage: () => assert.fail('no Module says anything of these commands') });
		const [told, asked]: [string[], string[]] = [[], []];
		const context = { cwd, hasUI: true, ui: { notify: (text: string) => told.push(text), confirm: async (_: string, text: string) => (asked.push(text), false) }, sessionManager: { getSessionId: () => 'p1', getSessionFile: () => undefined } };
		const raise = async (name: string, event: object) => (await handlers.get(name)!(event, context)) as Record<string, unknown> | undefined;
		await raise('session_start', { reason: 'startup' });
		assert.match(((await raise('before_agent_start', { systemPrompt: 'You are pi.' }))!.systemPrompt as string), /^You are pi\.\n\n[^]*- Keep each line short/);
		assert.ok(((await raise('resources_discover', {}))!.skillPaths as string[]).some((path) => path.endsWith('/recall')));
		assert.deepEqual(await raise('input', { text: 'hello', source: 'interactive' }), { action: 'continue' });
		assert.match((await raise('tool_call', { toolName: 'bash', input: { command: 'git push --no-verify' } }))!.reason as string, /kalfa guardrails refused/);
		assert.match((await raise('tool_call', { toolName: 'bash', input: { command: 'cd x && A=1 git clean -fd' } }))!.reason as string, /did not allow/);
		assert.deepEqual(asked, ['cd x && A=1 git clean -fd']);
		assert.equal(await raise('tool_call', { toolName: 'bash', input: { command: 'ls' } }), undefined);
		assert.equal(process.env.KALFA_HARNESS_SESSION, 'p1');
		assert.match(told.join('\n'), /kalfa setup install --harness pi/);
	} finally {
		for (const name of Object.keys(process.env)) if (!(name in before)) delete process.env[name];
		Object.assign(process.env, before);
	}
});

test('the extension for pi refuses a step that can cause a payment, also when kalfa gives no answer', async () => {
	const { env, cwd } = machine();
	writeFileSync(join(env.HOME, '.config/kalfa/config.yaml'), 'schema: 2\nmodules: [guardrails]\npayments:\n  commands:\n    - { program: shopctl, words: [order, create], buys: an order at the invented shop }\n');
	const handlers = new Map<string, (event: object, context: object) => unknown>();
	const program = join(tempDir(), 'kalfa');
	writeFileSync(program, `#!/bin/sh\nexec "${process.execPath}" "${join(import.meta.dirname, '../src/cli/bin.ts')}" "$@"\n`, { mode: 0o755 });
	const before = { ...process.env };
	for (const name of Object.keys(process.env)) if (/^(?:BOOSTER|KALFA|XDG)_/.test(name)) delete process.env[name];
	Object.assign(process.env, env, { KALFA_BIN: program });
	try {
		pi({ on: (name, handler) => void handlers.set(name, handler as never), sendMessage: () => {} });
		const context = { cwd, hasUI: false, ui: {}, sessionManager: { getSessionId: () => 'p1', getSessionFile: () => undefined } };
		const call = async (command: string) => ((await handlers.get('tool_call')!({ toolName: 'bash', toolCallId: 'c1', input: { command } }, context)) as { reason: string } | undefined)?.reason;
		await handlers.get('session_start')!({ reason: 'startup' }, context);
		assert.match((await call('shopctl order create'))!, /can cause a payment: shopctl order create \(an order at the invented shop\)/);
		assert.equal(await call('shopctl order list'), undefined);
		assert.match((await call('git push --no-verify'))!, /kalfa guardrails refused/);
		writeFileSync(program, '#!/bin/sh\necho broken >&2; exit 1\n');
		assert.match((await call('shopctl order create'))!, /gave no answer \(broken\)/);
		for (const other of ['shopctl order list', 'git push --no-verify']) assert.equal(await call(other), undefined, 'no other fault of kalfa stops a command');
	} finally {
		for (const name of Object.keys(process.env)) if (!(name in before)) delete process.env[name];
		Object.assign(process.env, before);
	}
});

/** A host program that keeps its sessions in a file, and writes down what it was asked. */
function hostProgram(): { program: string; asked: () => { verb: string; document: Record<string, unknown> }[] } {
	const dir = tempDir();
	const program = join(dir, 'Lagoon.sh');
	writeFileSync(join(dir, 'sessions.json'), '[]');
	writeFileSync(
		join(dir, 'host.mjs'),
		`import { appendFileSync, readFileSync, writeFileSync } from 'node:fs';
const [, verb] = process.argv.slice(2);
const document = JSON.parse(readFileSync(0, 'utf8'));
appendFileSync('${dir}/asked', JSON.stringify({ verb, document }) + '\\n');
const sessions = JSON.parse(readFileSync('${dir}/sessions.json', 'utf8'));
const save = (all) => writeFileSync('${dir}/sessions.json', JSON.stringify(all));
const answers = {
	sessions: () => ({ sessions }),
	start: ({ cwd, env }) => (save([...sessions, { id: 'n1', cwd, agent: env.KALFA_AGENT, role: env.KALFA_AGENT_ROLE, state: 'working', more: 1 }]), { id: 'n1' }),
	prompt: ({ when }) => (when === 'ready' ? { taken: false, why: 'it works on something' } : { taken: true }),
	close: ({ id }) => (save(sessions.filter((each) => each.id !== id)), {}),
	notify: () => ({ error: 'nobody is there' }),
};
console.log(JSON.stringify(answers[verb](document)));
`,
	);
	writeFileSync(program, `#!/bin/sh\nexec "${process.execPath}" "${dir}/host.mjs" "$@"\n`, { mode: 0o755 });
	return { program, asked: () => readFileSync(join(dir, 'asked'), 'utf8').trim().split('\n').map((line) => JSON.parse(line)) };
}

test('a host that answers retire after the time limit gets no close, and one that does not know the verb does', () => {
	const hostWith = (retire: string) => {
		const dir = tempDir();
		const program = join(dir, 'lagoon');
		writeFileSync(program, `#!/bin/sh\ncat > /dev/null\necho "$2" >> "${dir}/asked"\nif [ "$2" = retire ]; then ${retire}; else echo '{}'; fi\n`, { mode: 0o755 });
		return { host: hostWithin(2_000)({ KALFA_HOST: program, KALFA_SESSION: 's1', PATH: tempDir() })!, asked: () => readFileSync(join(dir, 'asked'), 'utf8').trim().split('\n') };
	};
	const work = { task: 'wall', text: 'It stands' };

	const slow = hostWith("sleep 4; echo '{}'");
	assert.throws(() => endSession(slow.host, 's1', work), /^KalfaError: lagoon retire: .*ETIMEDOUT/);
	assert.deepEqual(slow.asked(), ['retire']);

	const old = hostWith(`echo '{"error":"no verb retire"}'; exit 1`);
	assert.equal(endSession(old.host, 's1', work), true);
	assert.deepEqual(old.asked(), ['retire', 'close']);
});

test('a host that answers the verbs is the host of its sessions, and booster stays that of its own', async () => {
	const { kalfa, cwd } = machine();
	const { program, asked } = hostProgram();
	const inHost = { KALFA_HOST: program, KALFA_SESSION: 's 7', PATH: tempDir(), KALFA_HARNESS: 'reef' };
	assert.deepEqual([hostSessionOf(inHost)?.host, hostSessionOf(inHost)?.id, hostSessionOf({ ...inHost, BOOSTER_SESSION_ID: 'b', BOOSTER_SOCKET: '/s' })?.host], ['lagoon', 's 7', 'booster']);
	const host = agentHostOf(inHost)!;
	assert.equal(host.start('/work', 'infra', 'worker', 'Do it'), 'n1');
	assert.deepEqual(asked()[0], { verb: 'start', document: { protocol: 1, cwd: '/work', prompt: 'Do it', name: 'infra', harness: 'reef', env: { KALFA_AGENT: 'infra', KALFA_AGENT_ROLE: 'worker' } } });
	assert.deepEqual(host.sessions(), [{ id: 'n1', dir: '/work', agent: 'infra', role: 'worker', shell: false, doing: 'working' }]);
	assert.equal(host.promptIfReady('n1', 'x'), 'it works on something');
	host.prompt('n1', 'x');
	host.closeFinished('n1', 'wall', 'It stands');
	assert.deepEqual(asked().at(-1)!.document, { protocol: 1, id: 'n1', task: 'wall', result: 'It stands' });
	assert.throws(() => host.resultWaits('infra', undefined, 'x'), /lagoon notify: nobody is there/);
	assert.deepEqual(asked().at(-1), { verb: 'notify', document: { protocol: 1, text: 'x', agent: 'infra' } });
	assert.throws(() => host.resultWaits('infra', 's 7', 'x', 'github.com/o/infra'));
	assert.deepEqual(asked().at(-1)!.document, { protocol: 1, text: 'x', agent: 'infra', session: 's 7', repository: 'github.com/o/infra' });

	const check = await kalfa(['setup', 'check', '--host', program, '--start']);
	assert.equal(check.code, 1);
	assert.match(check.out, /ok +sessions +0 live\nok +start +session n1\nok +sessions +the new session is listed\nok +prompt [^]*problem +notify [^]*ok +close/);
	assert.equal((await kalfa(['setup', 'check', '--host', program])).code, 0);
	assert.match((await kalfa(['setup', 'check', '--host', join(cwd, 'none')])).out, /problem +sessions +none sessions: /);
});
