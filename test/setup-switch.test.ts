// kalfa setup enable and disable, the recommended Modules, and the state that a
// setup screen reads: from a machine with no settings on.
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { main } from '../src/cli/main.ts';
import { loadSettings, settingsPath } from '../src/core/settings.ts';
import { captureIo, gitRepo, tempDir } from './helpers.ts';

function machine(settings?: string, cwd = tempDir()) {
	const env = { HOME: tempDir() };
	const path = settingsPath(env);
	if (settings !== undefined) {
		mkdirSync(dirname(path), { recursive: true });
		writeFileSync(path, settings);
	}
	const kalfa = async (...args: string[]) => {
		const io = captureIo(cwd, env);
		const code = await main(args, io);
		return { code, out: io.stdout.join('\n'), err: io.stderr.join('\n'), json: () => JSON.parse(io.stdout.join('\n')) };
	};
	const modules = async (): Promise<Record<string, { on: string[]; default: boolean; advice?: unknown; setup?: { done: boolean } }>> =>
		Object.fromEntries((await kalfa('setup', 'modules', '--json')).json().modules.map((module: { name: string }) => [module.name, module]));
	return { env, path, kalfa, modules, text: () => readFileSync(path, 'utf8') };
}

test('with no settings the recommended Modules are on, and each Module says why it is recommended or not', async () => {
	const modules = await machine().modules();
	assert.deepEqual(Object.entries(modules).filter(([, { on }]) => on.length).map(([name, { on }]) => [name, on]), ['guardrails', 'memory', 'meter', 'planner', 'rules'].map((name) => [name, ['default']]));
	assert.deepEqual(Object.values(modules).filter(({ advice }) => !advice), []);
	assert.equal(modules.sync!.setup!.done, false);
	assert.equal(modules.memory!.setup, undefined);
});

test('settings from before ADR 0008 keep each Module that they had on', async () => {
	const { modules } = machine('schema: 1\nmodules: [memory, meter]\n');
	assert.deepEqual(Object.entries(await modules()).filter(([, { on }]) => on.length).map(([name]) => name), ['agents', 'memory', 'meter', 'planner', 'rules', 'sync']);
});

test('the first change writes down what was on until then, with what goes along', async () => {
	const { kalfa, path, modules, text } = machine();
	const dry = (await kalfa('setup', 'enable', 'agents', '--dry-run', '--json')).json();
	assert.equal(existsSync(path), false);
	const done = (await kalfa('setup', 'enable', 'agents', '--json')).json();
	assert.deepEqual(done, { schema: 2, action: 'enable', module: 'agents', changes: true, written: true, settings: path, also: [], on: ['machine'], notes: [], next: 'kalfa setup install' });
	assert.deepEqual({ ...dry, written: true }, done, 'the plan is the result, but for written');
	assert.equal(text(), 'schema: 2\nmodules:\n  - guardrails\n  - memory\n  - meter\n  - planner\n  - rules\n  - agents\n');

	const off = (await kalfa('setup', 'disable', 'planner', '--json')).json();
	assert.deepEqual([off.also, off.on, off.notes], [['agents'], [], ['agents goes off too, since it needs planner']]);
	assert.equal(text(), 'schema: 2\nmodules:\n  - guardrails\n  - memory\n  - meter\n  - rules\n');
	assert.equal((await kalfa('planner', 'task', 'list')).code, 1, 'no Module is always on');
	assert.deepEqual((await kalfa('setup', 'enable', 'agents', '--json')).json().also, ['planner']);
	assert.deepEqual((await modules()).planner!.on, ['machine']);
});

test('the comments and the order of the settings stay, and an old name counts as its Module of today', async () => {
	const before = '# my machine\nschema: 2\nmachine: box\nmodules:\n  - meter # what it costs\n  - requests\n# the rest\nrecap:\n  after-days: 3\n';
	const { kalfa, text } = machine(before);
	const again = (await kalfa('setup', 'enable', 'requests', '--json')).json();
	assert.deepEqual([again.module, again.changes, again.written, again.next], ['agents', false, false, undefined]);
	assert.equal(text(), before);
	await kalfa('setup', 'disable', 'agents');
	assert.equal(text(), '# my machine\nschema: 2\nmachine: box\nmodules:\n  - meter # what it costs\n# the rest\nrecap:\n  after-days: 3\n');

	const old = machine('# mine\nschema: 1\nmodules: [meter] # one\nmodules-off: [sync]\n');
	await old.kalfa('setup', 'disable', 'agents');
	assert.equal(old.text(), '# mine\nschema: 2\nmodules: [meter, planner, rules, memory] # one\n');
});

test('an unknown Module is refused, with a document for a program; a stale name can be taken out', async () => {
	const { kalfa, env } = machine('schema: 2\nmodules: [gone]\n');
	for (const name of ['nothing', 'setup']) {
		for (const action of ['enable', 'disable']) {
			const { code, err, json } = await kalfa('setup', action, name, '--json');
			assert.equal(code, 1);
			assert.deepEqual([json().action, json().written, json().refused.reason], [action, false, 'unknown-module']);
			assert.ok(err.includes(json().refused.message), 'a person reads the same');
		}
	}
	assert.equal((await kalfa('setup', 'enable', '../x')).code, 2);
	assert.equal((await kalfa('setup', 'enable')).code, 2);
	assert.deepEqual((await kalfa('setup', 'modules', '--json')).json().unknown, [{ name: 'gone', by: 'machine' }]);
	assert.equal((await kalfa('setup', 'disable', 'gone')).code, 0);
	assert.deepEqual(loadSettings(env).modules, []);
});

test('disable says that kalfa.yaml of the repository still turns the Module on, and leaves that file alone', async () => {
	const root = gitRepo({ 'kalfa.yaml': 'schema: 1\nmodules: [memory, elsewhere]\n' });
	const { kalfa } = machine(undefined, root);
	const done = (await kalfa('setup', 'disable', 'memory', '--json')).json();
	assert.deepEqual(done.on, ['project']);
	assert.match(done.notes.join(), /kalfa\.yaml of this repository still turns memory on here/);
	assert.equal(readFileSync(join(root, 'kalfa.yaml'), 'utf8'), 'schema: 1\nmodules: [memory, elsewhere]\n');
	assert.deepEqual((await kalfa('setup', 'modules', '--json')).json().unknown, [{ name: 'elsewhere', by: 'project' }]);
});

test('settings that cannot be read are a refusal too, and stay as they are', async () => {
	const { kalfa, text } = machine('schema: 1\nmodules: 3\n');
	const { code, json } = await kalfa('setup', 'enable', 'meter', '--json');
	assert.deepEqual([code, json().refused.reason], [1, 'other']);
	assert.equal(text(), 'schema: 1\nmodules: 3\n');
});

test('doctor --json says for each harness whether kalfa is installed there, and what to watch for a change', async () => {
	const { kalfa, env } = machine();
	const { harnesses, watch } = (await kalfa('setup', 'doctor', '--json')).json();
	assert.deepEqual(harnesses.map(({ name, settings, installed }: Record<string, unknown>) => ({ name, settings, installed })), [{ name: 'claude', settings: join(env.HOME, '.claude/settings.json'), installed: false }]);
	assert.deepEqual(watch.map((path: string) => path.slice(env.HOME!.length + 1)), ['.config/kalfa/config.yaml', '.local/share/kalfa/memory', '.cache/kalfa/lines'], 'also who has which Task, which no Task Record says');
	assert.equal((await kalfa('setup', 'doctor', '--json', '--smoke')).code, 2);
});
