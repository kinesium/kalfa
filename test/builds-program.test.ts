// How a dev build's programs are run (ADR 0009): what counts as one that ran, and
// what stays of one that hangs.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';
import { Overran, run } from '../src/core/builds/program.ts';
import { tempDir } from './helpers.ts';

const sh = (script: string, options: { input?: string; limitMs?: number } = {}) => run('sh', ['-c', script], { cwd: tempDir(), env: { PATH: process.env.PATH }, limitMs: 20_000, alone: true, ...options });
const MORE_THAN_A_PIPE_HOLDS = 'x'.repeat(4 * 1024 * 1024);

test('a program that ends without reading its input ran, and its exit code says how', () => {
	const { ok, stdout } = sh('echo {}', { input: MORE_THAN_A_PIPE_HOLDS });
	assert.deepEqual([ok, stdout], [true, '{}\n']);
	const failed = sh('echo "Error: no" >&2; exit 3', { input: MORE_THAN_A_PIPE_HOLDS });
	assert.deepEqual([failed.ok, failed.why], [false, 'Error: no']);
});

test('a program that is not there did not run', () => {
	const { ok, why } = run('no-such-program', [], { cwd: tempDir(), env: { PATH: process.env.PATH }, limitMs: 20_000 });
	assert.equal(ok, false);
	assert.match(why, /^no-such-program did not run: /);
});

test('a program that hangs ends at its limit, with everything that it started', () => {
	const mark = `47.${process.pid}`;
	assert.throws(() => sh(`sleep ${mark} & sleep ${mark}`, { limitMs: 1000 }), Overran);
	assert.equal(spawnSync('pgrep', ['-f', `^sleep ${mark}`], { encoding: 'utf8' }).stdout, '');
});
