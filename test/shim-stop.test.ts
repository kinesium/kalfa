// The calls that the shim refuses itself unless Node judged them (`<event>:stop`), with
// the invented shop of payment-fixtures.ts, a stub for Node and each bash that is here:
// macOS has 3.2 in /bin.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, readFileSync, realpathSync, utimesSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { eventTable, writeMachineEventTable } from '../src/core/fast-path.ts';
import { paymentSteps } from '../src/core/payments/steps.ts';
import { loadSettings } from '../src/core/settings.ts';
import { coreWith } from '../src/modules/core.ts';
import { pathOf, tempDir, tempRepo } from './helpers.ts';
import { SHOP } from './payment-fixtures.ts';
import { shimIn } from './shim-fixtures.ts';

const BUY = 'shopctl order create --plan small';
const TOOL = 'mcp__any_server__create_order';
const bashes = [...new Set([realpathSync(join(pathOf('bash'), 'bash')), realpathSync('/bin/bash')])];

const bin = tempDir();
const shim = shimIn(bin, eventTable([coreWith(SHOP)]));
const started = join(bin, 'started');

function node(name: string, script: string): string {
	const path = join(bin, name);
	writeFileSync(path, `#!/bin/bash\necho x >> '${started}'\n${script}\n`);
	chmodSync(path, 0o755);
	return path;
}
const ANSWER = '{"deny":"no\\n\'$x\' \\ %s ü"}\n';
writeFileSync(join(bin, 'answer'), ANSWER);
const NODES = {
	silent: node('silent', 'cat > /dev/null'),
	denies: node('denies', `cat > /dev/null; cat '${join(bin, 'answer')}'; echo a note >&2`),
	echoes: node('echoes', 'cat'),
	fails: node('fails', "printf '{\"half\":'; echo 'boom: no such thing' >&2; echo more >&2; exit 1"),
	killed: node('killed', 'kill -9 $$'),
	hangs: node('hangs', 'exec sleep 20'),
	missing: join(bin, 'no-node-here'),
};

interface Call {
	bash: string;
	node?: keyof typeof NODES;
	dirs?: NodeJS.ProcessEnv;
	cwd?: string;
	program?: string;
}

function machine(settings?: string) {
	const dirs = { XDG_CONFIG_HOME: join(tempDir(), 'config'), XDG_CACHE_HOME: join(tempDir(), 'cache'), XDG_DATA_HOME: join(tempDir(), 'data') };
	mkdirSync(join(dirs.XDG_CACHE_HOME, 'kalfa'), { recursive: true });
	writeFileSync(join(dirs.XDG_CACHE_HOME, 'kalfa', 'events'), '');
	if (settings !== undefined) {
		mkdirSync(join(dirs.XDG_CONFIG_HOME, 'kalfa'), { recursive: true });
		writeFileSync(join(dirs.XDG_CONFIG_HOME, 'kalfa', 'config.yaml'), settings);
	}
	return dirs;
}
const bare = machine();

const starts = () => (existsSync(started) ? readFileSync(started, 'utf8').split('\n').length - 1 : 0);

function call(tool: string, input: object, { bash, node: stub = 'silent', dirs = bare, cwd = tempDir(), program = shim }: Call) {
	const before = starts();
	const env = { ...process.env, BOOSTER_SESSION_ID: undefined, KALFA_AGENT: undefined, KALFA_AGENT_ROLE: undefined, ...dirs, KALFA_NODE: NODES[stub] };
	const event = tool.startsWith('mcp__') ? 'tool.before' : 'command.before';
	const { status, stdout, stderr } = spawnSync(bash, [program, 'fake', event], { cwd, env, input: JSON.stringify({ session_id: 's', tool_name: tool, tool_input: input }), encoding: 'utf8' });
	return { status, stdout, stderr, starts: starts() - before };
}
const run = (command: string, how: Call) => call('Bash', { command }, how);

test('a command and a tool that are not on the list start no Node', () => {
	const long = 'echo lorem ipsum order create '.repeat(2_000);
	for (const bash of bashes) {
		for (const command of ['ls -la', 'npm test', 'git commit -m "order create"', 'shopctl order list', 'shopctl renew', 'curl https://example.com', 'curl https://api.shop.example/', 'nice -n 5 npm test', 'ls | xargs rm', 'find . -exec rm {} +', 'ssh host uptime', long]) {
			const expected = command.includes('api.shop.example') ? 1 : 0;
			assert.deepEqual(run(command, { bash }), { status: 0, stdout: '', stderr: '', starts: expected }, `${bash}: ${command.slice(0, 60)}`);
		}
		for (const tool of ['mcp__any_server__list_orders', 'mcp__any_server__recreate_order', 'mcp__create_order__list']) assert.deepEqual(call(tool, { note: 'create_order' }, { bash }), { status: 0, stdout: '', stderr: '', starts: 0 }, tool);
	}
});

test('one that is on the list starts Node once, and what Node says goes to the harness as it is', () => {
	for (const bash of bashes)
		for (const [tool, input] of [['Bash', { command: BUY }], ['Monitor', { command: `cd /x\n${BUY}` }], ['Bash', { command: `nice -n 5 ${BUY}` }], ['Bash', { command: 'echo create | xargs shopctl order' }], ['Bash', { command: 'find . -exec shopctl order {} +' }], [TOOL, { plan: 'small' }], ['Bash', { command: `${'echo a; '.repeat(4_000)}${BUY}` }]] as const) {
			assert.deepEqual(call(tool, input, { bash }), { status: 0, stdout: '', stderr: '', starts: 1 });
			assert.deepEqual(call(tool, input, { bash, node: 'denies' }), { status: 0, stdout: ANSWER, stderr: 'a note\n', starts: 1 });
			assert.equal(call(tool, input, { bash, node: 'echoes' }).stdout, JSON.stringify({ session_id: 's', tool_name: tool, tool_input: input }), 'Node gets the whole payload');
		}
});

test('when Node does not start, fails or is killed, the shim refuses the call itself, with nothing of a half answer', () => {
	const why = { missing: /no-node-here/, fails: /\(boom: no such thing\)/, killed: /did not run/ };
	for (const bash of bashes)
		for (const [stub, reason] of Object.entries(why) as [keyof typeof why, RegExp][])
			for (const [tool, input] of [['Bash', { command: BUY }], [TOOL, {}]] as const) {
				const { status, stdout, stderr } = call(tool, input, { bash, node: stub });
				assert.deepEqual([status, stdout], [2, ''], `${bash} ${stub}`);
				assert.match(stderr, /^kalfa refused a call that names a step that can cause a payment/);
				assert.match(stderr, reason);
				assert.equal(stderr.trim().split('\n').length, 1);
				assert.deepEqual(run('ls', { bash, node: stub }), { status: 0, stdout: '', stderr: '', starts: 0 }, 'every other command runs');
			}
});

test('a Node that hangs is no pass: the shim refuses before the harness gives the hook up', () => {
	const text = readFileSync(shim, 'utf8');
	assert.equal(text.split(' -t 8 ').length, 2);
	const quick = join(bin, 'quick-hook');
	writeFileSync(quick, text.replace(' -t 8 ', ' -t 1 '));
	for (const bash of bashes) {
		const start = Date.now();
		const { status, stdout, stderr } = run(BUY, { bash, node: 'hangs', program: quick });
		assert.deepEqual([status, stdout], [2, '']);
		assert.match(stderr, /no answer in 8 seconds/);
		assert.ok(Date.now() - start < 10_000, 'it does not wait for Node to end');
	}
});

test('the steps that a machine or a repository adds are stopped the same, also by a table that is older than the settings', () => {
	const steps = paymentSteps.parse({ commands: [{ program: 'fairctl', words: ['stall', 'rent'], buys: 'a stall at the invented fair' }] });
	const dirs = machine('schema: 2\nmodules: []\npayments:\n  commands:\n    - { program: fairctl, words: [stall, rent], buys: a stall at the invented fair }\n');
	writeMachineEventTable(dirs, [coreWith(SHOP)], { project: undefined, machine: loadSettings(dirs) });
	const root = tempRepo({ 'kalfa.yaml': 'schema: 1\n' });
	mkdirSync(join(root, '.kalfa'));
	writeFileSync(join(root, '.kalfa/events'), `${eventTable([coreWith(steps)]).join('\n')}\n`);
	const refused = (cwd: string, how: Pick<Call, 'dirs' | 'bash'>) => run('fairctl stall rent', { cwd, node: 'fails', ...how }).status === 2;
	for (const bash of bashes) {
		assert.equal(refused(tempDir(), { bash, dirs }), true, 'the table of the machine');
		assert.equal(refused(root, { bash }), true, 'the table of the repository');
		assert.equal(refused(tempDir(), { bash }), false);
	}
	const later = new Date(Date.now() + 60_000);
	utimesSync(join(dirs.XDG_CONFIG_HOME, 'kalfa/config.yaml'), later, later);
	utimesSync(join(root, 'kalfa.yaml'), later, later);
	for (const bash of bashes) assert.deepEqual([refused(tempDir(), { bash, dirs }), refused(root, { bash })], [true, true], 'an old table');
});
