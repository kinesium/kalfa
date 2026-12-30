// Which Modules are on (ADR 0008): the list of the machine or what kalfa
// recommends, what each Module requires, what the environment has itself, and
// the names in a list that are gone.
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { parseDocument } from 'yaml';
import { dispatch } from '../src/core/dispatcher.ts';
import { eventTable } from '../src/core/fast-path.ts';
import { activeModules, isModuleOn, listNotice, moduleSwitches } from '../src/core/listed-modules.ts';
import { currentNames, standIn } from '../src/core/module-names.ts';
import { turnOff, turnOn } from '../src/core/module-switch.ts';
import type { Project } from '../src/core/project.ts';
import { FolderModules } from '../src/core/registry.ts';
import { DEFAULT_SETTINGS, loadSettings } from '../src/core/settings.ts';
import { handlerContext, kalfaModules, machineWith } from './fakes.ts';
import { machineNamed, tempDir, tempRepo } from './helpers.ts';

const env = { HOME: tempDir(), PATH: '' };
const registry = new FolderModules([
	tempRepo({
		'base/module.yaml': 'schema: 2\nsummary: b\nrecommended: true\n',
		'top/module.yaml': 'schema: 2\nsummary: t\nrequires: [middle]\n',
		'middle/module.yaml': 'schema: 2\nsummary: m\nrequires: [base]\nrecommended: hosted\n',
		'counter/module.yaml': 'schema: 2\nsummary: c\ndoes: [usage, context-renewal]\n',
		'one-way/module.yaml': 'schema: 2\nsummary: x\nrequires: [other-way]\n',
		'other-way/module.yaml': 'schema: 2\nsummary: x\nrequires: [one-way]\n',
		'broken/module.yaml': 'schema: 2\n',
	}),
]);
const project = (...modules: string[]): Project => ({ root: '/r', file: { schema: 1, modules, plans: [], settings: {} } });
const on = (here: Partial<Parameters<typeof activeModules>[1]>) => activeModules(registry, { project: undefined, machine: DEFAULT_SETTINGS, env, ...here });
const names = (here: Parameters<typeof on>[0]) => on(here).modules.map(({ name }) => name);

test('a machine where nobody chose has the recommended Modules, some of them only beside a session host; a list is all there is', () => {
	assert.deepEqual(names({}), ['base']);
	assert.deepEqual(names({ env: { ...env, KALFA_HOST: 'castro host' } }), ['base', 'middle']);
	assert.deepEqual(names({ machine: machineWith({ modules: [] }) }), []);
	assert.deepEqual(names({ machine: machineWith({ modules: [] }), project: project('counter') }), ['counter'], 'a project adds its own');
});

test('what a Module requires is on before it, also in a circle; a broken or an unknown one is named and the others go on', () => {
	assert.deepEqual(names({ machine: machineWith({ modules: ['top'] }) }), ['base', 'middle', 'top']);
	assert.deepEqual(names({ machine: machineWith({ modules: ['one-way'] }) }), ['other-way', 'one-way']);
	const { modules, unknown, problems } = on({ machine: machineWith({ modules: ['broken', 'gone', 'base'] }) });
	assert.deepEqual([modules.map(({ name }) => name), unknown], [['base'], ['gone']]);
	assert.match(problems.join(), /^the Module broken is left out: .*summary/s);
	assert.deepEqual(moduleSwitches('middle', { project: project('top'), machine: DEFAULT_SETTINGS, env }, registry), ['required']);
	assert.deepEqual(moduleSwitches('base', { project: project('base'), machine: DEFAULT_SETTINGS, env }, registry), ['default', 'project']);
});

test('a Module stays out where the environment has all of its duties, not one of them', () => {
	const machine = machineWith({ modules: ['counter'] });
	assert.deepEqual(names({ machine, duties: new Set(['usage']) }), ['counter']);
	assert.deepEqual(names({ machine, duties: new Set(['usage', 'context-renewal']) }), []);
});

test('one turned on brings what it requires, and one turned off takes what requires it; the first change writes the recommended ones down', () => {
	const settings = parseDocument('schema: 2\n');
	turnOn(settings, 'top', registry, env);
	assert.deepEqual(settings.toJS().modules, ['base', 'middle', 'top']);
	turnOff(settings, 'middle', registry, env);
	assert.deepEqual(settings.toJS().modules, ['base']);
});

test('settings from before ADR 0008 keep every Module that they left on', () => {
	const read = (text: string) => {
		const { XDG_CONFIG_HOME, ...rest } = machineNamed('box');
		mkdirSync(join(XDG_CONFIG_HOME!, 'kalfa'), { recursive: true });
		writeFileSync(join(XDG_CONFIG_HOME!, 'kalfa', 'config.yaml'), text);
		return loadSettings({ ...rest, XDG_CONFIG_HOME }).modules;
	};
	assert.deepEqual(read('schema: 1\nmodules: []\n'), ['planner', 'rules', 'agents', 'memory', 'sync']);
	assert.deepEqual(read('schema: 1\nmodules: [herdr, plans, requests]\nmodules-off: [memory]\n'), ['herdr', 'planner', 'agents', 'rules', 'sync']);
	assert.deepEqual(read('schema: 1\nmodules: []\nsettings:\n  sync:\n    remote: x\n'), ['planner', 'rules', 'agents', 'memory'], 'a sync that was set up was on by its name alone');
	assert.equal(isModuleOn('planner', { project: undefined, machine: DEFAULT_SETTINGS, env }, kalfaModules), true);
});

test('a name that is gone stands for the Module of today, once', () => {
	assert.equal(standIn('requests'), 'agents');
	assert.equal(standIn('plans'), 'planner');
	assert.equal(standIn('toString'), 'toString', 'an inherited key is no name');
	assert.deepEqual(currentNames(['requests', 'memory', 'agents']), ['agents', 'memory']);
});

test('the notice names the list and the new name, and is not there for a list of today', () => {
	const machine = { where: 'modules: of the machine settings', names: ['memory', 'requests'] };
	assert.equal(listNotice([machine, { where: 'modules: of kalfa.yaml', names: ['agents'] }]), 'modules: of the machine settings names requests, which is now agents; write agents in its place');
	assert.equal(listNotice([{ where: 'x', names: ['agents', 'planner'] }]), undefined);
});

const GUARD = "schema: 2\nsummary: g\nrecommended: true\nevents:\n  command.before: { matches: 'push', on-failure: block }\n";
const UNREADABLE_GUARDS: Readonly<Record<string, Record<string, string>>> = {
	'no YAML': { 'guard/module.yaml': `${GUARD}  bad: [\n` },
	'a key that kalfa does not know': { 'guard/module.yaml': `${GUARD}wrong: yes\n` },
	'a slip in the condition itself': { 'guard/module.yaml': GUARD.replace('on-failure', 'on-failur') },
	'a slip in the name of the event': { 'guard/module.yaml': GUARD.replace('command.before', 'comand.before') },
	'the form of a newer kalfa': { 'guard/module.yaml': GUARD.replace('schema: 2', 'schema: 3') },
	'a setting that is no schema': { 'guard/module.yaml': `${GUARD}settings:\n  one: { description: d, type: nothing }\n` },
	'a skill without its text': { 'guard/module.yaml': GUARD, 'guard/skills/one/other.md': 'x' },
};

for (const [fault, files] of Object.entries(UNREADABLE_GUARDS)) {
	test(`a guard that cannot be read stops the command, whether it was chosen or is recommended: ${fault}`, async () => {
		const modules = new FolderModules([tempRepo(files)]);
		for (const machine of [machineWith({ modules: ['guard'] }), DEFAULT_SETTINGS]) {
			const context = { ...handlerContext([]), machine };
			const { block, notice } = await dispatch({ harness: 'fake', cwd: '/repo', name: 'command.before', command: 'git push' }, modules, context);
			assert.match(block.join(), /^kalfa: Module guard failed on command\.before: .*\(the action is stopped because this guard could not run\)$/s);
			assert.match(notice.join(), /the Module guard is left out/);
			const active = activeModules(modules, context);
			assert.deepEqual([active.modules, eventTable(active.guards, context)], [[], ['command.before']], 'the shim starts kalfa for every command');
			assert.deepEqual((await dispatch({ harness: 'fake', cwd: '/repo', name: 'prompt.submit', prompt: 'hi' }, modules, context)).block, [], 'the user can still ask for the repair');
		}
	});
}

test('a condition with a slip holds up a command, and never the prompt of the user', async () => {
	const modules = new FolderModules([tempRepo({ 'guard/module.yaml': "schema: 2\nsummary: g\nevents:\n  prompt.submit: { on-failur: block }\n  command.before: { on-failur: block }\n" })]);
	const { guards } = activeModules(modules, { project: undefined, machine: machineWith({ modules: ['guard'] }), env });
	assert.deepEqual(guards.map(({ failClosed }) => failClosed), [['command.before']]);
});

test('a Module that cannot be read and guards nothing is left out, and the command passes', async () => {
	const modules = new FolderModules([tempRepo({ 'watch/module.yaml': "schema: 2\nevents:\n  command.before: { matches: 'push' }\n  session.start:\n" })]);
	const { block, notice } = await dispatch({ harness: 'fake', cwd: '/repo', name: 'command.before', command: 'git push' }, modules, { ...handlerContext([]), machine: machineWith({ modules: ['watch'] }) });
	assert.deepEqual(block, []);
	assert.match(notice.join(), /the Module watch is left out/);
});
