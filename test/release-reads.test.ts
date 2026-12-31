// The check that the newest release reads what this kalfa writes
// (scripts/release-reads.ts).
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, readFileSync, writeFileSync } from 'node:fs';
import { delimiter, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { parse } from 'yaml';
import type { GitHub } from '../scripts/release-github.ts';
import { keysBeforeSnapshots, readByRelease, settingsFaults, snapshotsHere } from '../scripts/release-reads.ts';
import { KEYS_FILE, type SettingsKeys } from '../scripts/settings-keys.ts';
import { tempDir } from './helpers.ts';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const SCRIPT = join(ROOT, 'scripts/release-reads.ts');
const [ONE, TWO, THREE] = ['one\n', 'two\n', 'three\n'].map((text) => Buffer.from(text)) as [Buffer, Buffer, Buffer];

const idByGit = (content: Buffer): string => execFileSync('git', ['hash-object', '--stdin'], { input: content, encoding: 'utf8' }).trim();

const newestHas = (tag: string, snapshots: readonly Buffer[]): GitHub => ({
	get: (path) => {
		if (path === 'repos/kinesium/kalfa/releases/latest') return { tag_name: tag };
		assert.equal(path, `repos/kinesium/kalfa/contents/test/fixtures/home-format?ref=${tag}`);
		return snapshots.length ? snapshots.map((content, n) => ({ name: `${n + 1}.json`, sha: idByGit(content) })) : undefined;
	},
	post: () => assert.fail('the check writes nothing'),
});

test('a number passes only after a release that reads it, also one that writes it not yet', () => {
	assert.match(readByRelease(newestHas('v1.0.0', [ONE, TWO]), [ONE, TWO, THREE]).faults.join('\n'), /^v1\.0\.0 does not read number 3 of the Memory home/);
	assert.deepEqual(readByRelease(newestHas('v1.1.0', [ONE, TWO, THREE]), [ONE, TWO, THREE]), { release: 'v1.1.0', faults: [] });
	assert.deepEqual(readByRelease(newestHas('v1.1.0', [ONE, TWO, THREE]), [ONE, TWO]).faults, []);
});

test('the form of a number that is released stays as it is', () => {
	assert.match(readByRelease(newestHas('v1.0.0', [ONE, TWO]), [ONE, THREE]).faults.join('\n'), /^test\/fixtures\/home-format\/2\.json is not the one of v1\.0\.0/);
});

test('a release from before the snapshots reads nothing, and no release at all is no answer', () => {
	assert.equal(readByRelease(newestHas('v0.1.0', []), [ONE, TWO]).faults.length, 2);
	assert.throws(() => readByRelease({ ...newestHas('', []), get: () => undefined }, [ONE]), /no newest release/);
});

const NONE = { 'config.yaml': [], 'kalfa.yaml': [], 'module.yaml': [] };
const inConfig = (...keys: string[]): SettingsKeys => ({ ...NONE, 'config.yaml': keys });

const releaseWithKeys = (keys?: SettingsKeys): GitHub => ({
	get: (path) => {
		assert.equal(path, `repos/kinesium/kalfa/contents/${KEYS_FILE}?ref=v1.0.0`);
		return keys && { content: Buffer.from(JSON.stringify(keys)).toString('base64').replace(/.{60}/g, '$&\n') };
	},
	post: () => assert.fail('the check writes nothing'),
});

const refusedIn = (release: SettingsKeys | undefined, keys: SettingsKeys, onlyRead: SettingsKeys = NONE, before: SettingsKeys = NONE): string[] =>
	settingsFaults(releaseWithKeys(release), 'v1.0.0', { keys, onlyRead, before }).map((fault) => /^v1\.0\.0 refuses a config\.yaml with (\S+), .* ONLY_READ/.exec(fault)?.[1] ?? fault);

test('a new key of a settings file passes only after a release that reads it, or while kalfa only reads it', () => {
	const [old, now] = [inConfig('machine'), inConfig('machine', 'pay', 'pay/tools', 'pay/tools/[]')];
	assert.deepEqual(refusedIn(old, now), ['pay'], 'the key alone, and nothing below it');
	assert.deepEqual(refusedIn(old, now, inConfig('pay')), []);
	assert.deepEqual(refusedIn(now, now), []);
	assert.deepEqual(refusedIn(now, old), [], 'a release may read more');
	assert.deepEqual(refusedIn(inConfig('machine', 'pay'), now), ['pay/tools']);
});

test('a listed value counts as a key does, and a value where the release lists none is no new one', () => {
	assert.deepEqual(refusedIn(inConfig('schema', 'schema=2'), inConfig('schema', 'schema=3')), ['schema=3']);
	assert.deepEqual(refusedIn(inConfig('kind'), inConfig('kind', 'kind=small')), []);
	assert.deepEqual(refusedIn(inConfig('on', 'on/*', 'on/*=start'), inConfig('on', 'on/*', 'on/*=start', 'on/*=end')), ['on/*=end']);
});

test('the settings of a Module that the release has are held to it, and those of a Module it does not have are not', () => {
	const release = inConfig('settings', 'settings/*', 'settings/*/**', 'settings/memory', 'settings/memory/hits');
	assert.deepEqual(refusedIn(release, inConfig('settings', 'settings/memory', 'settings/memory/hits', 'settings/memory/days', 'settings/later', 'settings/later/line')), ['settings/memory/days']);
});

test('a release from before the snapshot of the keys reads what the last one without it does', () => {
	assert.deepEqual(refusedIn(undefined, inConfig('machine', 'pay'), NONE, inConfig('machine')), ['pay']);
	const { 'config.yaml': keys } = keysBeforeSnapshots(ROOT);
	assert.deepEqual([keys.includes('machine'), keys.includes('payments')], [true, false]);
});

test('the check does not pass when GitHub does not answer', () => {
	const bin = tempDir();
	writeFileSync(join(bin, 'gh'), '#!/bin/sh\necho "error connecting to api.github.com" >&2\nexit 1\n');
	chmodSync(join(bin, 'gh'), 0o755);
	const { status, stdout, stderr } = spawnSync(process.execPath, [SCRIPT], { encoding: 'utf8', env: { ...process.env, PATH: `${bin}${delimiter}${process.env['PATH']}` } });
	assert.deepEqual([status, stdout], [2, '']);
	assert.match(stderr, /^::error::nobody knows whether .* run it again when GitHub answers: .*error connecting/m);
});

test('the snapshots that are compared are those of the numbers that a home gets', () => {
	assert.deepEqual(snapshotsHere(ROOT, 2), [1, 2].map((format) => readFileSync(join(ROOT, `test/fixtures/home-format/${format}.json`))));
});

test('a group of the CI that is always read runs the check', () => {
	const { jobs } = parse(readFileSync(join(ROOT, '.github/workflows/ci.yml'), 'utf8')) as { jobs: Record<string, { needs?: string[]; steps: { run?: string; if?: string; env?: Record<string, string> }[] }> };
	const [found, ...more] = Object.entries(jobs).flatMap(([group, { steps }]) => steps.filter(({ run }) => run === 'node scripts/release-reads.ts').map((step) => ({ group, step })));
	assert.ok(found && more.length === 0);
	assert.ok(jobs['test']!.needs!.includes(found.group));
	assert.deepEqual([found.step.if, found.step.env], [undefined, { GH_TOKEN: '${{ github.token }}' }]);
});
