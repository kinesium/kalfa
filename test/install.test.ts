import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readdirSync, readFileSync, readlinkSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { claudeAdapter } from '../src/adapters/claude/adapter.ts';
import { claudeUser } from '../src/adapters/claude/user.ts';
import { buildCommand } from '../src/cli/commands/build.ts';
import { installCommand, uninstallCommand } from '../src/cli/commands/install.ts';
import { KalfaError } from '../src/core/errors.ts';
import { captureIo, gitRepo, tempRepo } from './helpers.ts';

const modulesDir = tempRepo({
	'guardrails/module.yaml': "schema: 2\nsummary: Hard rules\napprovals:\n  ask: ['git clean *', 'git restore *']\n",
	'memory/module.yaml': 'schema: 2\nsummary: What was learned\n',
	'meter/module.yaml': 'schema: 2\nsummary: How full a session is\n',
	'planner/module.yaml': 'schema: 2\nsummary: The work\n',
});
const pkg = tempRepo({ 'package.json': '{}\n', 'dist/kalfa-hook': '', 'dist/adapters/claude/status-tap': '' });
const shim = join(pkg, 'dist/kalfa-hook');
const tap = join(pkg, 'dist/adapters/claude/status-tap');
const adapters = new Map([['claude', claudeAdapter]]);
const install = installCommand(adapters, () => [modulesDir], () => pkg);
const uninstall = uninstallCommand(adapters, () => [modulesDir]);

const FOREIGN = { matcher: 'Bash', hooks: [{ type: 'command', command: 'operator-own-hook', timeout: 5 }] };
const OPERATOR = {
	model: 'opus',
	statusLine: { type: 'command', command: '~/.claude/statusline.sh --short' },
	permissions: { allow: ['Bash(ls)'], ask: ['Bash(git restore *)'] },
	hooks: { PreToolUse: [FOREIGN], Notification: [{ hooks: [{ type: 'command', command: 'notify-me' }] }] },
};

const machineSettings = (modules: string) => `schema: 2\nmodules: ${modules}\n`;

/** A Module `name` whose `module.mjs` has a machine step with these functions; a function can write to the file `calls` in HOME. */
const withStep = (name: string, step: string): Record<string, string> => ({
	[`${name}/module.yaml`]: `schema: 2\nsummary: The Module ${name}\n`,
	[`${name}/module.mjs`]: `import { appendFileSync } from 'node:fs';\nimport { join } from 'node:path';\nconst call = (what, { env, moduleDir, dryRun }) => appendFileSync(join(env.HOME, 'calls'), \`\${what} ${name} \${moduleDir} dry=\${dryRun}\\n\`);\nexport default { machine: ${step} };\n`,
});

const ALL = '[guardrails, memory, meter, planner]';

function machine(settings: unknown, modules = ALL): string {
	const files: Record<string, string> = { '.config/kalfa/config.yaml': machineSettings(modules) };
	if (settings !== undefined) files['.claude/settings.json'] = JSON.stringify(settings);
	return tempRepo(files);
}

async function run(command: typeof install, home: string, ...args: string[]) {
	const io = captureIo(home, { HOME: home });
	const code = await command.run(args, io);
	return { code, out: io.stdout.join('\n') };
}

const settings = (home: string) => JSON.parse(readFileSync(join(home, '.claude/settings.json'), 'utf8'));
const backups = (home: string) => readdirSync(join(home, '.claude')).filter((name) => name.startsWith('settings.json.bak-kalfa-'));

test('install adds a hook per Core event, wraps the status line and adds the approvals, and keeps everything else', async () => {
	const home = machine(OPERATOR);
	const first = await run(install, home);
	assert.equal(first.code, 0);
	const after = settings(home);
	assert.equal(after.model, 'opus');
	assert.deepEqual(after.hooks.PreToolUse[0], FOREIGN, 'the foreign hook stays first');
	assert.deepEqual(after.hooks.PreToolUse.slice(1).map(({ matcher }: { matcher: string }) => matcher), ['Bash|Monitor', 'Edit|Write|NotebookEdit', '^mcp__.*', 'AskUserQuestion']);
	assert.deepEqual(after.hooks.PreToolUse[1], { matcher: 'Bash|Monitor', hooks: [{ type: 'command', command: `${shim} claude command.before`, timeout: 10 }] });
	assert.deepEqual(after.hooks.Notification, OPERATOR.hooks.Notification);
	for (const [hook, event] of [['SessionStart', 'session.start'], ['UserPromptSubmit', 'prompt.submit'], ['PostToolUse', 'tool.after']] as const) {
		assert.deepEqual(after.hooks[hook], [{ hooks: [{ type: 'command', command: `${shim} claude ${event}`, timeout: 10 }] }], hook);
	}
	assert.equal(after.statusLine.command, `${tap} ~/.claude/statusline.sh --short`);
	assert.deepEqual(after.permissions, { allow: ['Bash(ls)'], ask: ['Bash(git restore *)', 'Bash(git clean *)'] });
	assert.equal(backups(home).length, 1);
	assert.ok(existsSync(join(home, '.config/kalfa/install.yaml')));

	const second = await run(install, home);
	assert.match(second.out, /nothing to change/);
	assert.equal(backups(home).length, 1, 'no backup when nothing changes');
});

test("install takes over hand-written kalfa hooks without a second copy, and uninstall leaves the user's settings", async () => {
	const hand = { matcher: '^(startup|resume)$', hooks: [{ type: 'command', command: "'/old place/kalfa-hook' claude session.start", timeout: 10 }] };
	const before = { ...OPERATOR, hooks: { ...OPERATOR.hooks, SessionStart: [{ hooks: [{ type: 'command', command: 'herdr-state' }] }, hand] } };
	const home = machine(before);
	await run(install, home);
	const sessionStart = settings(home).hooks.SessionStart;
	assert.equal(sessionStart.length, 2);
	assert.equal(sessionStart[0].hooks[0].command, 'herdr-state');
	assert.equal(sessionStart[1].hooks[0].command, `${shim} claude session.start`);

	const removed = await run(uninstall, home);
	assert.equal(removed.code, 0);
	const left = settings(home);
	// The hand-written kalfa hook is kalfa's too, so it goes; the user's approval that a Module also wants stays.
	assert.deepEqual(left, { ...OPERATOR, hooks: { ...OPERATOR.hooks, SessionStart: [{ hooks: [{ type: 'command', command: 'herdr-state' }] }] } });
	assert.ok(!existsSync(join(home, '.config/kalfa/install.yaml')));
});

test('install then uninstall gives back the same settings content', async () => {
	const home = machine(OPERATOR);
	await run(install, home);
	await run(uninstall, home);
	assert.deepEqual(settings(home), OPERATOR);
});

test("install turns off the harness's own memory, and uninstall puts back the value it had", async () => {
	for (const before of [undefined, true]) {
		const operator = before === undefined ? OPERATOR : { ...OPERATOR, autoMemoryEnabled: before };
		const home = machine(operator);
		const { out } = await run(install, home);
		assert.equal(settings(home).autoMemoryEnabled, false);
		assert.match(out, /native-memory: autoMemoryEnabled = false; kalfa's Standing memory replaces it/);
		assert.equal((await run(install, home)).out.includes('native-memory'), false, 'a second install changes nothing');
		const { out: removed } = await run(uninstall, home);
		assert.match(removed, /autoMemoryEnabled put back/);
		assert.deepEqual(settings(home), operator);
	}
});

test('install sets the idle compaction size in env next to the user\'s variables; uninstall removes only it', async () => {
	const cases: Array<typeof OPERATOR & { env?: Record<string, string> }> = [OPERATOR, { ...OPERATOR, env: { MY_VAR: '1' } }, { ...OPERATOR, env: { CLAUDE_CODE_IDLE_COMPACT_MIN_TOKENS: '300000' } }];
	for (const operator of cases) {
		const home = machine(operator);
		const { out } = await run(install, home);
		assert.equal(settings(home).env.CLAUDE_CODE_IDLE_COMPACT_MIN_TOKENS, '100000');
		assert.match(out, /idle-compact: env\.CLAUDE_CODE_IDLE_COMPACT_MIN_TOKENS = "100000"; an idle session from 100k tokens is compacted/);
		assert.equal(settings(home).env.MY_VAR, operator.env?.MY_VAR);
		await run(uninstall, home);
		assert.deepEqual(settings(home), operator);
	}
});

test('an install.yaml from before the settings map still puts back the memory setting', async () => {
	const home = machine({ ...OPERATOR, autoMemoryEnabled: false });
	const state = { schema: 1, harnesses: { claude: { approvals: { allow: [], ask: [], deny: [] }, 'native-memory': { previous: true } } } };
	writeFileSync(join(home, '.config/kalfa/install.yaml'), JSON.stringify(state));
	await run(install, home);
	assert.deepEqual(JSON.parse(readFileSync(join(home, '.config/kalfa/install.yaml'), 'utf8')).harnesses.claude.settings['native-memory'], { previous: true });
	await run(uninstall, home);
	assert.equal(settings(home).autoMemoryEnabled, true);
});

test("the user's own memory setting stays theirs: already off, or changed after the install", async () => {
	const already = machine({ ...OPERATOR, autoMemoryEnabled: false });
	await run(install, already);
	await run(uninstall, already);
	assert.equal(settings(already).autoMemoryEnabled, false, 'kalfa did not turn it off, so it does not turn it on');

	const changed = machine(OPERATOR);
	await run(install, changed);
	const data = settings(changed);
	writeFileSync(join(changed, '.claude/settings.json'), JSON.stringify({ ...data, autoMemoryEnabled: true }));
	const { out } = await run(uninstall, changed);
	assert.match(out, /changed by hand; left as it is/);
	assert.equal(settings(changed).autoMemoryEnabled, true);
});

test('without a settings file, install writes one, and uninstall leaves it empty', async () => {
	const home = machine(undefined, '[meter]');
	await run(install, home);
	assert.equal(settings(home).statusLine.command, tap);
	assert.equal(backups(home).length, 0);
	await run(uninstall, home);
	assert.deepEqual(settings(home), {});
});

test('a dry run writes nothing', async () => {
	const home = machine(OPERATOR);
	const out = await run(install, home, '--dry-run');
	assert.match(out.out, /dry run: nothing was written/);
	assert.deepEqual(settings(home), OPERATOR);
	assert.ok(!existsSync(join(home, '.config/kalfa/install.yaml')));
});

test('a status line with a shell operator is refused, and nothing is written', async () => {
	const home = machine({ statusLine: { type: 'command', command: 'git branch | head -1' } });
	await assert.rejects(run(install, home), (error: Error) => error instanceof KalfaError && /shell operator/.test(error.message));
	assert.deepEqual(settings(home), { statusLine: { type: 'command', command: 'git branch | head -1' } });
});

test('the Claude user layout knows a quoted shim and a quoted tap as kalfa\'s', () => {
	const data = { hooks: { Stop: [{ hooks: [{ type: 'command', command: '"/a b/kalfa-hook" claude task.close' }] }] }, statusLine: { type: 'command', command: "'/a b/status-tap' own-line" } };
	assert.deepEqual(claudeUser.hooks(data, undefined), { statusLine: data.statusLine });
	assert.deepEqual(claudeUser.statusLine!(data, undefined), { ...data, statusLine: { type: 'command', command: 'own-line' } });
	assert.equal(claudeUser.hooks({ model: 'x' }, undefined).model, 'x');
	const same = { model: 'x' };
	assert.equal(claudeUser.hooks(same, undefined), same, 'unchanged data is the same object');
});

test("the Claude user layout names the programs of kalfa's hooks once each, quoted or not, and no other tool's", () => {
	const hook = (command: string) => ({ type: 'command', command });
	const data = {
		hooks: {
			Stop: [{ hooks: [hook('"/a b/kalfa-hook" claude task.close'), hook('/other/tool.sh')] }],
			SessionStart: [{ hooks: [hook('"/a b/kalfa-hook" claude session.start')] }, { hooks: [hook('/c/dist/kalfa-hook claude session.start')] }],
		},
	};
	assert.deepEqual(claudeUser.hookPrograms(data), ['/a b/kalfa-hook', '/c/dist/kalfa-hook']);
	assert.deepEqual(claudeUser.hookPrograms({ model: 'x' }), []);
});

test("a machine step's entries go into the agent's environment beside the user's; a Module switched off or uninstall puts back what was there", async () => {
	const dir = tempRepo(withStep('guardrails', "{ install: () => [], uninstall: () => [], agentEnv: ({ env }) => ({ GIT_CONFIG_COUNT: '1', GIT_CONFIG_VALUE_0: join(env.HOME, 'hooks') }) }"));
	const [withEnv, without] = [installCommand(adapters, () => [dir], () => pkg), uninstallCommand(adapters, () => [dir])];
	const operator = { ...OPERATOR, env: { MY_VAR: '1', GIT_CONFIG_COUNT: '2' } };
	const home = machine(operator, '[guardrails]');

	const { out } = await run(withEnv, home);
	assert.deepEqual(settings(home).env, { MY_VAR: '1', GIT_CONFIG_COUNT: '1', GIT_CONFIG_VALUE_0: join(home, 'hooks') });
	assert.match(out, /agent-env:GIT_CONFIG_VALUE_0: env\.GIT_CONFIG_VALUE_0 = ".*hooks"; in the environment of the agent's commands/);
	assert.deepEqual(JSON.parse(readFileSync(join(home, '.config/kalfa/install.yaml'), 'utf8')).harnesses.claude.settings['agent-env:GIT_CONFIG_COUNT'], { previous: '2', value: '1' });
	assert.equal((await run(withEnv, home)).out.includes('agent-env'), false, 'a second install changes nothing');

	writeFileSync(join(home, '.config/kalfa/config.yaml'), machineSettings('[]'));
	await run(withEnv, home);
	assert.deepEqual(settings(home).env, operator.env, 'the Module is off: its entries go, the earlier value comes back');

	writeFileSync(join(home, '.config/kalfa/config.yaml'), machineSettings('[guardrails]'));
	await run(withEnv, home);
	await run(without, home);
	assert.deepEqual(settings(home), operator);
});

test('install runs the steps of the machine Modules that are on and records them; uninstall and an install with the Module off undo only those; a failed step gives exit 1', async () => {
	const step = "{ install: (c) => (call('install', c), [c.moduleDir.split('/').at(-1) + ' set']), uninstall: (c) => (call('uninstall', c), [c.moduleDir.split('/').at(-1) + ' gone']) }";
	const dir = tempRepo({ ...withStep('guardrails', step), ...withStep('other', step) });
	const guardrails = join(dir, 'guardrails');
	const withSteps = installCommand(adapters, () => [dir], () => pkg);
	const home = machine(undefined, '[guardrails]');
	/** What the steps did in `where` since the last question. */
	const calls = (where = home) => {
		const path = join(where, 'calls');
		const lines = existsSync(path) ? readFileSync(path, 'utf8').trim().split('\n') : [];
		rmSync(path, { force: true });
		return lines;
	};

	const dry = await run(withSteps, home, '--dry-run');
	assert.equal(dry.code, 0);
	assert.match(dry.out, /guardrails Module:\n  guardrails set\ndry run: nothing was written$/);
	assert.deepEqual(calls(), [`install guardrails ${guardrails} dry=true`], "'other' is not on");

	assert.equal((await run(withSteps, home)).code, 0);
	assert.match(readFileSync(join(home, '.config/kalfa/install.yaml'), 'utf8'), /"steps": \[\n\s+"guardrails"\n\s+\]/);
	const off = machine(undefined, '[]');
	writeFileSync(join(off, '.config/kalfa/install.yaml'), readFileSync(join(home, '.config/kalfa/install.yaml')));
	assert.match((await run(withSteps, off)).out, /guardrails Module:\n  guardrails gone/);
	assert.deepEqual(calls(off), [`uninstall guardrails ${guardrails} dry=false`], 'the Module is off now, so install undoes its step');

	calls();
	assert.equal((await run(uninstallCommand(adapters, () => [dir]), home)).code, 0);
	assert.deepEqual(calls(), [`uninstall guardrails ${guardrails} dry=false`], "uninstall undoes only the recorded steps; 'other' never ran");
	assert.ok(!existsSync(join(home, '.config/kalfa/install.yaml')));

	const broken = tempRepo(withStep('guardrails', "{ install: () => { throw new Error('herdr is down'); }, uninstall: () => [] }"));
	const failIo = captureIo(home, { HOME: home });
	assert.equal(await installCommand(adapters, () => [broken], () => pkg).run([], failIo), 1);
	assert.match(failIo.stderr.join('\n'), /the guardrails Module's step failed: herdr is down/);
	assert.ok(existsSync(join(home, '.config/kalfa/install.yaml')), 'the settings are still written');
});

test('an install for one harness leaves the others as they are; one that speaks the contract gets no settings, and the last uninstall takes the steps out', async () => {
	const step = "{ install: () => ['set'], uninstall: (c) => (call('uninstall', c), ['gone']) }";
	const dir = tempRepo(withStep('guardrails', step));
	const home = machine(OPERATOR, '[guardrails]');
	const [put, take] = [installCommand(adapters, () => [dir], () => pkg), uninstallCommand(adapters, () => [dir])];
	const state = () => JSON.parse(readFileSync(join(home, '.config/kalfa/install.yaml'), 'utf8'));

	const { out } = await run(put, home, '--harness', 'castro');
	assert.match(out, /^castro: it asks kalfa itself, so no settings of it are written$/m);
	assert.deepEqual(settings(home), OPERATOR);
	assert.deepEqual([Object.keys(state().harnesses), state().steps], [['castro'], ['guardrails']]);

	await run(put, home);
	assert.deepEqual(Object.keys(state().harnesses).sort(), ['castro', 'claude'], 'no name: every harness');
	assert.match((await run(take, home, '--harness', 'claude')).out, /kalfa stays for castro$/);
	assert.deepEqual(settings(home), OPERATOR);
	assert.equal(existsSync(join(home, 'calls')), false);
	await run(take, home, '--harness', 'castro');
	assert.ok(existsSync(join(home, 'calls')) && !existsSync(join(home, '.config/kalfa/install.yaml')));
	await assert.rejects(run(put, home, '--harness', 'Not a name'), { name: 'UsageError' });
});

test("the skills and the rules of the machine's Modules are links in the harness's own folder, which a build does not write again, and go with the Module", async () => {
	const dir = tempRepo({ 'planner/module.yaml': 'schema: 2\nsummary: The work\n', 'planner/skills/continue/SKILL.md': '---\nname: continue\ndescription: d\n---\n', 'planner/rules/plans.md': '---\npaths: [docs/*.md]\n---\nOne line each.\n' });
	const home = machine(undefined, '[planner]');
	const [put, take] = [installCommand(adapters, () => [dir], () => pkg), uninstallCommand(adapters, () => [dir])];
	const link = join(home, '.claude/skills/continue');
	await run(put, home);
	assert.equal(readlinkSync(link), join(dir, 'planner/skills/continue'));
	assert.match(readFileSync(join(home, '.claude/rules/kalfa-planner-plans.md'), 'utf8'), /^---\npaths: \[docs/);
	const repo = gitRepo({ 'kalfa.yaml': 'schema: 1\nmodules: [planner]\n', '.gitignore': '.kalfa/\n.claude/\n' });
	const built = captureIo(repo, { HOME: home });
	assert.equal(await buildCommand(adapters, () => [dir]).run([], built), 0);
	assert.match(built.stdout.join('\n'), /claude:\n  nothing to write/);
	assert.match((await run(put, home)).out, /nothing to change/);
	writeFileSync(join(home, '.config/kalfa/config.yaml'), machineSettings('[]'));
	await run(put, home);
	assert.equal(existsSync(link), false);

	const own = machine(undefined, '[planner]');
	mkdirSync(join(own, '.claude/skills/continue'), { recursive: true });
	assert.match((await run(put, own)).out, /exists and kalfa did not link it; the skill 'continue' is not linked/);
	await run(take, own);
	assert.ok(existsSync(join(own, '.claude/skills/continue')), 'a folder of the user stays');
});

test('settings from before ADR 0008 have the Modules that were always on, and a gone name in them is told', async () => {
	const dir = tempRepo({ 'planner/module.yaml': "schema: 2\nsummary: d\napprovals:\n  allow: ['kalfa plan list*']\n" });
	const command = installCommand(adapters, () => [dir], () => pkg);
	for (const modules of ['[]', '[plans]']) {
		const home = tempRepo({ '.config/kalfa/config.yaml': `schema: 1\nmodules: ${modules}\nmodules-off: [agents, memory, sync]\n` });
		const io = captureIo(home, { HOME: home });
		assert.equal(await command.run([], io), 0);
		assert.deepEqual(settings(home).permissions, { allow: ['Bash(kalfa plan list*)'] });
		assert.doesNotMatch(io.stderr.join('\n'), /is now/, 'the list was read as it was meant');
	}
	const home = machine(undefined, '[plans]');
	const io = captureIo(home, { HOME: home });
	await command.run([], io);
	assert.deepEqual(io.stderr, ['kalfa: modules: of the machine settings names plans, which is now planner; write planner in its place']);
});
