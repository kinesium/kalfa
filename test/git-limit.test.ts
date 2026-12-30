// The time that a piece of work has for its gits: a git that did not come to its
// end is never an answer.
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { delimiter, join } from 'node:path';
import { test } from 'node:test';
import { GitCutOff, gitSync, needTime, withinLimit, withoutLimit, workUntil } from '../src/core/git-limit.ts';
import { tempDir } from './helpers.ts';

/** Runs a stand-in for git, a part of a shell script. */
function runs(script: string) {
	const dir = tempDir();
	writeFileSync(join(dir, 'git'), `#!/bin/sh\n${script}\n`, { mode: 0o755 });
	return gitSync(['status'], { cwd: dir, encoding: 'utf8', env: { PATH: [dir, process.env.PATH].join(delimiter) } });
}

test('a git that takes longer than the work has ends with it, and one is not begun after that', () => {
	const at = Date.now();
	assert.throws(() => withinLimit(at + 300, () => runs('exec sleep 20')), (error: Error) => error instanceof GitCutOff && /git status did not end in the time/.test(error.message));
	assert.ok(Date.now() - at < 5_000);
	assert.throws(() => withinLimit(at, () => runs('exit 0')), (error: Error) => error instanceof GitCutOff && /git status did not begin/.test(error.message));
});

test('a git that someone ended is no answer; one that failed is, also with a fault of its own', () => {
	assert.throws(() => runs('kill -TERM $$'), (error: Error) => error instanceof GitCutOff && /was ended by SIGTERM/.test(error.message));
	assert.equal(runs('exit 3').status, 3);
	assert.equal(runs('kill -ABRT $$').signal, 'SIGABRT');
	assert.equal(withinLimit(Date.now() + 20_000, () => runs('echo fine')).stdout, 'fine\n');
});

test('the limit goes with the work through an await, a wider one inside it changes nothing, and work side by side keeps its own', async () => {
	const pause = () => new Promise((resolve) => setTimeout(resolve, 5));
	const [near, far] = [Date.now() + 10_000, Date.now() + 90_000];
	const seen = async () => (await pause(), workUntil());
	assert.deepEqual(await Promise.all([withinLimit(near, seen), withinLimit(far, seen), seen()]), [near, far, Infinity]);
	assert.equal(await withinLimit(near, () => withinLimit(far, seen)), near);
	assert.equal(await withinLimit(near, () => withoutLimit(seen)), Infinity);
	assert.throws(() => withinLimit(Date.now() + 100, () => needTime(1_000, 'the move')), /the move did not begin/);
});
