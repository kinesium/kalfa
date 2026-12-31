// The keys of the settings files: the snapshot of them that a release takes
// along, and the ones that kalfa reads and does not write yet.
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { parse } from 'yaml';
import { KEYS_FILE, keysIn, settingsKeys } from '../scripts/settings-keys.ts';
import { initCommand } from '../src/cli/commands/init.ts';
import { newModule } from '../src/core/new-module.ts';
import { keysHeld, keysRefusedBy, ONLY_READ, onlyReadKeys, type SettingsFile } from '../src/core/only-read-keys.ts';
import { modulesRoot } from '../src/core/package-root.ts';
import { editSettings } from '../src/core/settings-edit.ts';
import { settingsPath } from '../src/core/settings.ts';
import { captureIo, gitRepo, tempDir } from './helpers.ts';

const ROOT = fileURLToPath(new URL('..', import.meta.url));

test('the snapshot has the keys of the settings files as they are', () => {
	assert.deepEqual(JSON.parse(readFileSync(join(ROOT, KEYS_FILE), 'utf8')), settingsKeys(ROOT), 'a settings file has other keys now: run node scripts/settings-keys.ts and commit the snapshot (docs/releases.md)');
});

test('each key that is only read is one of its file', () => {
	const keys = settingsKeys(ROOT);
	for (const file of Object.keys(ONLY_READ) as SettingsFile[]) assert.deepEqual(onlyReadKeys(file).filter((key) => !keys[file].includes(key)), [], file);
});

test('the keys of a schema: those in lists and unions, listed values, names of any kind, and what nothing checks', () => {
	const command = { type: 'object', additionalProperties: false, properties: { run: { type: 'string' }, when: { enum: ['now', 'later'] } } };
	const schema = {
		type: 'object',
		additionalProperties: false,
		properties: {
			steps: { type: 'array', items: { anyOf: [{ const: true }, command] } },
			byEvent: { type: 'object', propertyNames: { enum: ['start', 'end'] }, additionalProperties: { type: 'integer' } },
			free: {},
		},
	};
	assert.deepEqual(keysIn(schema), ['byEvent', 'byEvent/*', 'byEvent/*=end', 'byEvent/*=start', 'free', 'free/**', 'steps', 'steps/[]', 'steps/[]/run', 'steps/[]/when', 'steps/[]/when=later', 'steps/[]/when=now', 'steps/[]=true']);
});

test('a key is found in settings by its path, its listed value or its name', () => {
	const data = { schema: 3, events: { 'file.before': { 'in-role': { main: '.' } }, 'turn.end': null }, needs: [{ capability: 'file-block' }] };
	const held = ['schema=3', 'events/*/in-role', 'events/*=file.before', 'needs/[]/capability=file-block'];
	assert.deepEqual(keysHeld(data, [...held, 'schema=2', 'payments', 'events/*/matches', 'events/*=tool.before', 'needs/[]/capability=usage', 'schema/below']), held);
});

test('a release refuses the keys that have its number, and a later one reads them', () => {
	const onlyRead = { payments: '1.0.0', 'recap/after-days': '1.1.0' };
	const text = 'schema: 2\npayments: {}\nrecap:\n  after-days: 3\n';
	assert.deepEqual(keysRefusedBy('1.0.0', onlyRead, text), ['payments']);
	assert.deepEqual(keysRefusedBy('1.1.0', onlyRead, text), ['recap/after-days']);
	assert.deepEqual(keysRefusedBy('1.2.0', onlyRead, text), []);
	assert.deepEqual(keysRefusedBy('1.0.0', onlyRead, 'schema: 2\n'), []);
	assert.deepEqual(keysRefusedBy('1.0.0', onlyRead, 'payments: ['), [], 'a text that cannot be read has its problem elsewhere');
});

test('a command writes no key that is only read, and leaves one that a person wrote', () => {
	const env = { HOME: tempDir() };
	const path = settingsPath(env);
	const onlyRead = ['recap', 'settings/memory/recall-hits'];
	assert.throws(() => editSettings(env, (settings) => settings.setIn(['recap', 'after-days'], 3), { onlyRead }), /was not changed: this needs recap, which this kalfa reads and does not write yet/);
	mkdirSync(dirname(path), { recursive: true });
	const byHand = 'schema: 2\nrecap:\n  after-days: 3\n';
	writeFileSync(path, byHand);
	assert.throws(() => editSettings(env, (settings) => settings.setIn(['settings', 'memory', 'recall-hits'], 3), { onlyRead, dryRun: true }), /this needs settings\/memory\/recall-hits/);
	assert.equal(readFileSync(path, 'utf8'), byHand);
	editSettings(env, (settings) => settings.set('machine', 'one'), { onlyRead });
	assert.equal(readFileSync(path, 'utf8'), `${byHand}machine: one\n`);
});

test('the files that kalfa makes for a repository and for a new Module have no key that is only read', async () => {
	const repo = gitRepo({ 'docs/plan.md': '---\ntype: plan\n---\n# A Plan\n' });
	assert.equal(await initCommand(new Map(), () => [modulesRoot({})]).run(['--module', 'docs', '--plans', 'docs/*.md'], captureIo(repo)), 0);
	const { dir } = newModule('mine', tempDir());
	const made: [SettingsFile, string][] = [['kalfa.yaml', repo], ['module.yaml', dir]];
	for (const [file, folder] of made) assert.deepEqual(keysHeld(parse(readFileSync(join(folder, file), 'utf8')), onlyReadKeys(file)), [], file);
});
