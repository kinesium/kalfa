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
import { readByRelease, snapshotsHere } from '../scripts/release-reads.ts';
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
