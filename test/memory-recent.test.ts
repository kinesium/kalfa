// What agents learned lately, and the way back for one write (ADR 0008).
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { main } from '../src/cli/main.ts';
import { memoryHome } from '../src/core/memory/homes.ts';
import { captureIo, gitRepo, tempDir } from './helpers.ts';

test('each write of a rule or a record is listed, and goes back alone while nothing changed it since', async () => {
	const env = { HOME: tempDir(), PATH: process.env.PATH };
	const repo = gitRepo();
	const run = async (args: string[], stdin = '') => {
		const io = captureIo(repo, env, stdin);
		const code = await main(args, io);
		return { code, out: io.stdout.join('\n'), err: io.stderr.join('\n') };
	};
	const learned = async () => JSON.parse((await run(['memory', 'recent', '--json'])).out).learned as { commit: string; changes: { kind: string; id: string; change: string; summary: string; layer: string }[] }[];
	assert.match((await run(['memory', 'recent'])).out, /^Learned · 0 changes in 14 days/);

	await run(['rules', 'add', '--layer', 'personal', '--id', 'short', '--summary', 'Keep each line short']);
	await run(['rules', 'add', '--layer', 'personal', '--id', 'eggs', '--summary', 'How eggs are counted', '--skill', 'Use when you count eggs'], 'Twice.');
	await run(['memory', 'add', '--type', 'fact', '--layer', 'project', '--id', 'tide', '--summary', 'The tide is high'], 'At noon.');
	await run(['rules', 'change', 'short', '--summary', 'Keep each line very short']);
	const writes = await learned();
	assert.deepEqual(writes.map(({ changes }) => changes.map(({ kind, id, change, summary }) => [kind, id, change, summary])).flat(), [
		['rule', 'short', 'changed', 'Keep each line very short'],
		['record', 'tide', 'added', 'The tide is high'],
		['skill', 'eggs', 'added', 'Use when you count eggs'],
		['rule', 'short', 'added', 'Keep each line short'],
	]);
	const [changed, tide, , first] = writes.map(({ commit }) => commit) as [string, string, string, string];

	assert.match((await run(['memory', 'undo', first])).err, /rules\/short\.md was changed after/);
	assert.equal((await run(['memory', 'undo', changed.slice(0, 8)])).code, 0);
	assert.match((await run(['rules', 'list'])).out, /Keep each line short/);
	assert.equal((await run(['memory', 'undo', tide])).code, 0);
	assert.equal(existsSync(join(memoryHome(env), 'projects')), false, 'the record is gone, with the folder it was alone in');
	assert.match((await run(['memory', 'undo', 'deadbeef'])).err, /no Memory home of this place has the commit/);
	assert.equal((await run(['memory', 'undo', 'x y'])).code, 1);
});
