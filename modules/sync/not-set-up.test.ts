// The sync can be on before it has a remote and a key: each of its events is
// quiet then, and nothing is sent.
import assert from 'node:assert/strict';
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { dispatch } from '../../src/core/dispatcher.ts';
import { main } from '../../src/cli/main.ts';
import { eventTable } from '../../src/core/fast-path.ts';
import { DEFAULT_SETTINGS, loadSettings, type Settings } from '../../src/core/settings.ts';
import { turnOff, turnOn } from '../../src/core/module-switch.ts';
import { editSettings } from '../../src/core/settings-edit.ts';
import { kalfaModules, machineWith, ownModule, registry } from '../../test/fakes.ts';
import { captureIo, gitRepo, tempDir } from '../../test/helpers.ts';
import { runApart } from './background.ts';
import { connect } from './init.ts';
import { isSyncOn, syncTarget } from './settings.ts';
import sync from './module.ts';

const ON = machineWith({ modules: ['sync'] });
const READY: Settings = { schema: 2, modules: [], 'sync-list': ['github.com/o/*'], settings: { sync: { remote: '/nowhere/home.git' } } };

test('each event of the sync is quiet before its setup, and makes no file', async () => {
	const env = { HOME: tempDir(), PATH: process.env.PATH };
	const root = gitRepo();
	const context = { project: { root, file: undefined }, machine: ON, env, capabilities: new Set<never>(), homeSync: () => sync.homeSyncOf(env, ON) };
	const base = { harness: 'fake', cwd: root, sessionId: 's' };
	const events = [
		{ ...base, name: 'turn.end' as const },
		{ ...base, name: 'section.close' as const, task: 't', section: { title: 'One', parts: new Map() } },
		{ ...base, name: 'task.close' as const, task: 't', record: 'r' },
	];
	const only = registry(ownModule('sync'));
	for (const event of events) {
		const { context: said, notice, block } = await dispatch(event as never, only, context);
		assert.deepEqual([said, notice, block], [[], [], []], event.name);
	}
	assert.deepEqual(eventTable([ownModule('sync')], context), ['session.start'], 'the shim starts Node for none of the others');
	assert.equal(await sync.homeSyncOf(env, ON), undefined, 'a session start asks no remote');
	for (const when of ['now', 'idle'] as const) await runApart(env, when, { after: () => assert.fail('a sync ran') });
	assert.deepEqual(readdirSync(env.HOME), []);
});

test('it syncs where it is on for the machine and set up', () => {
	assert.equal(isSyncOn(DEFAULT_SETTINGS), false);
	assert.equal(isSyncOn(ON), false, 'not set up');
	assert.equal(isSyncOn(READY), false, 'off');
	assert.equal(isSyncOn({ ...READY, modules: ['sync'] }), true);
	assert.equal(isSyncOn({ ...READY, modules: ['sync'], settings: {} }), false);
});

test('the setup turns the Module on', async () => {
	const env = { HOME: tempDir(), PATH: process.env.PATH };
	const io = captureIo(tempDir(), env);
	assert.equal(await main(['sync', 'init'], io), 0);
	assert.match(io.stdout.join('\n'), /Still missing:\n--remote/);
	connect(env, ['github.com/o/*'], { remote: { url: '/nowhere/home.git' } as never });
	const settings = loadSettings(env);
	assert.deepEqual([settings.modules?.includes('sync'), isSyncOn(settings), syncTarget(env)?.remote.url], [true, true, '/nowhere/home.git']);
	editSettings(env, (file) => turnOff(file, 'sync', kalfaModules, env));
	assert.equal(isSyncOn(loadSettings(env)), false);
	editSettings(env, (file) => turnOn(file, 'sync', kalfaModules, env));
	assert.equal(isSyncOn(loadSettings(env)), true);
	assert.equal(existsSync(join(env.HOME, '.local', 'share', 'kalfa', 'memory-shared')), false);
});
