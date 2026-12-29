import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { modulesCommand } from '../src/cli/commands/module.ts';
import { moduleCatalog } from '../src/core/module-catalog.ts';
import { captureIo, tempDir, tempRepo } from './helpers.ts';
import { machineWith } from './fakes.ts';

const packageDir = tempRepo({
	'alpha/module.yaml': 'schema: 2\nsummary: Alpha does one thing\nabout: >\n  Alpha does\n  one thing. And more.\nrequires: [beta]\nrecommended: true\nwhy: It is good.\n',
	'beta/module.yaml': 'schema: 2\nsummary: Beta does another\n',
	'gamma/module.yaml': 'schema: 2\nsummary: Gamma\n',
	'not-a-module/notes.md': 'no module.yaml\n',
});
const ownDir = tempRepo({ 'delta/module.yaml': 'schema: 2\nsummary: Delta lives in its own repository\n' });
const command = modulesCommand(() => [packageDir, ownDir]);

/** A HOME whose machine settings turn on `modules`. */
function machineEnv(modules: string[]): NodeJS.ProcessEnv {
	const home = tempDir();
	mkdirSync(join(home, '.config', 'kalfa'), { recursive: true });
	writeFileSync(join(home, '.config', 'kalfa', 'config.yaml'), `schema: 2\nmodules: [${modules.join(', ')}]\n`);
	return { HOME: home };
}

async function list(cwd: string, env: NodeJS.ProcessEnv, ...args: string[]) {
	const io = captureIo(cwd, env);
	const code = await command.run([ ...args], io);
	return { code, out: io.stdout.join('\n'), err: io.stderr.join('\n') };
}

test('module list shows each Module with what turns it on here and its short summary', async () => {
	const env = machineEnv(['alpha', 'beta']);
	const repo = tempRepo({ 'kalfa.yaml': 'schema: 1\nmodules: [beta, delta]\n' });
	const { code, out, err } = await list(repo, env);
	assert.equal(code, 0);
	assert.equal(err, '');
	assert.equal(
		out,
		[
			'Modules · 3 on, 1 off',
			'',
			'on    alpha   machine settings               Alpha does one thing',
			'on    beta    machine settings, kalfa.yaml   Beta does another',
			'on    delta   kalfa.yaml                     Delta lives in its own repository',
			'off   gamma                                  Gamma',
			'',
			'Turn one on or off for this machine: kalfa setup enable <name>, kalfa setup disable <name>',
			'Turn one on for this repository: add it to modules: in kalfa.yaml, then kalfa setup build',
		].join('\n'),
	);
});

test('module list outside a repository and in one without kalfa.yaml says how Modules turn on there', async () => {
	const env = machineEnv(['gamma']);
	const outside = await list(tempDir(), env);
	assert.match(outside.out, /^on +gamma +machine settings +Gamma$/m);
	assert.match(outside.out, /\nTurn one on or off for this machine: kalfa setup enable <name>, kalfa setup disable <name>$/);
	const bare = await list(tempRepo(), env);
	assert.match(bare.out, /\nTurn one on for this repository: kalfa setup init --module <name>, since it has no kalfa\.yaml$/);
});

test('module list --json: every Module with what it is and what turns it on; absent values without a key', async () => {
	const repo = tempRepo({ 'kalfa.yaml': 'schema: 1\nmodules: [delta]\n' });
	const { code, out } = await list(repo, machineEnv(['alpha']), '--json');
	assert.equal(code, 0);
	const rest = { default: false, recommended: false, requires: [], uses: [], does: [] };
	assert.deepEqual(JSON.parse(out), {
		schema: 2,
		modules: [
			{ ...rest, name: 'alpha', title: 'alpha', folder: packageDir, summary: 'Alpha does one thing', description: 'Alpha does one thing. And more.', on: ['machine'], recommended: true, advice: { recommended: true, why: 'It is good.' }, requires: ['beta'] },
			{ ...rest, name: 'beta', title: 'beta', folder: packageDir, summary: 'Beta does another', description: 'Beta does another', on: ['required'] },
			{ ...rest, name: 'delta', title: 'delta', folder: ownDir, summary: 'Delta lives in its own repository', description: 'Delta lives in its own repository', on: ['project'] },
			{ ...rest, name: 'gamma', title: 'gamma', folder: packageDir, summary: 'Gamma', description: 'Gamma', on: [] },
		],
		unknown: [],
		problems: [],
	});
});

test('one Module alone: what it needs, its settings and its long text', async () => {
	const { out } = await list(tempDir(), machineEnv([]), 'alpha');
	assert.match(out, /^alpha · Alpha does one thing\n[^]*state +off\n[^]*requires +beta\n[^]*advice +recommended: It is good\.\n[^]*\nAlpha does one thing\. And more\.\n/);
});

test('a broken Module, a Module in two folders and a name no folder holds are problems, and the rest is still listed', async () => {
	const broken = tempRepo({
		'alpha/module.yaml': 'schema: 2\n',
		'beta/module.yaml': 'schema: 2\nsummary: Beta\n',
		'gamma/module.yaml': 'schema: 2\nsummary: Gamma\n',
	});
	const clash = tempRepo({ 'beta/module.yaml': 'schema: 2\nsummary: Beta again\n' });
	const repo = tempRepo({ 'kalfa.yaml': 'schema: 1\nmodules: [gone]\n' });
	const catalog = moduleCatalog([broken, clash], { machine: machineWith({ modules: ['missing'] }), project: { root: repo, file: { schema: 1, modules: ['gone'], plans: [], settings: {} } }, env: {} });
	const [alpha, beta, gamma] = catalog.modules;
	assert.equal(alpha?.manifest, undefined);
	assert.match(alpha?.problem ?? '', new RegExp(`^${join(broken, 'alpha', 'module.yaml')}.*summary`, 's'));
	assert.deepEqual(beta, { name: 'beta', folder: broken, on: [], recommended: false, problem: `Module 'beta' is in more than one Module folder (${broken}, ${clash}); keep one` });
	assert.deepEqual([gamma?.manifest?.summary, gamma?.problem], ['Gamma', undefined]);
	assert.deepEqual(catalog.problems, ["the machine settings turn on 'missing', and no Module folder holds it", "kalfa.yaml turns on 'gone', and no Module folder holds it"]);

	const io = captureIo(repo, machineEnv(['missing']));
	await modulesCommand(() => [broken, clash]).run([], io);
	assert.match(io.stdout.join('\n'), /^problem +alpha +.*module\.yaml/m);
	assert.match(io.stdout.join('\n'), /^off +gamma +Gamma$/m);
	assert.deepEqual(io.stderr, ["kalfa: the machine settings turn on 'missing', and no Module folder holds it", "kalfa: kalfa.yaml turns on 'gone', and no Module folder holds it"]);
});
