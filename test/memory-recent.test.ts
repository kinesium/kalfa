// What agents learned lately, and the way back for one write (ADR 0008).
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { main } from '../src/cli/main.ts';
import { formatPath, homeFormat, LIVE_FORMAT } from '../src/core/memory/home-format.ts';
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

test('only a write of rules, skills or records goes back, and the format of the home stays', async () => {
	const env = { HOME: tempDir(), PATH: process.env.PATH };
	const repo = gitRepo({ '.gitignore': '.kalfa/\n' });
	const home = memoryHome(env);
	const run = async (args: string[], stdin = '') => {
		const io = captureIo(repo, env, stdin);
		const code = await main(args, io);
		return { code, err: io.stderr.join('\n') };
	};
	const ok = async (args: string[], stdin = '') => {
		const { code, err } = await run(args, stdin);
		assert.equal(code, 0, `${args.join(' ')}: ${err}`);
		return execFileSync('git', ['-C', home, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
	};
	const first = await ok(['rules', 'add', '--layer', 'personal', '--id', 'short', '--summary', 'Keep each line short']);
	const before = homeFormat(home)!;
	const task = await ok(['planner', 'task', 'start', 'Build the wall', '--done-when', 'it stands', '--task', 'wall']);
	const raise = await ok(['planner', 'task', 'update', '--task', 'wall'], '**Notes:** Stone\n');
	assert.deepEqual([before < LIVE_FORMAT, homeFormat(home)], [true, LIVE_FORMAT]);
	for (const commit of [task, raise]) assert.match((await run(['memory', 'undo', commit])).err, /is no write of rules or records alone/);
	assert.equal((await run(['planner', 'task', 'show', '--task', 'wall'])).code, 0);

	rmSync(formatPath(home));
	const raisedByRule = await ok(['rules', 'add', '--layer', 'personal', '--id', 'eggs', '--summary', 'Count the eggs']);
	const format = readFileSync(formatPath(home), 'utf8');
	await ok(['memory', 'undo', raisedByRule]);
	assert.equal(readFileSync(formatPath(home), 'utf8'), format, 'the write that made the file takes only its rule back');
	await ok(['memory', 'undo', first]);
	assert.deepEqual([existsSync(join(home, 'personal')), readFileSync(formatPath(home), 'utf8')], [false, format]);
});

test('the removal of the last record of a project is listed, and goes back', async () => {
	const env = { HOME: tempDir(), PATH: process.env.PATH };
	const repo = gitRepo();
	const run = async (args: string[], stdin = '') => {
		const io = captureIo(repo, env, stdin);
		assert.equal(await main(args, io), 0, io.stderr.join('\n'));
		return io.stdout.join('\n');
	};
	const learned = async () => JSON.parse(await run(['memory', 'recent', '--json'])).learned as { commit: string; changes: { id: string; change: string }[] }[];
	await run(['memory', 'add', '--type', 'fact', '--layer', 'project', '--id', 'tide', '--summary', 'The tide is high'], 'At noon.');
	const [added] = await learned();
	await run(['memory', 'undo', added!.commit]);
	const [removed] = await learned();
	assert.deepEqual(removed!.changes.map(({ id, change }) => [id, change]), [['tide', 'removed']]);
	await run(['memory', 'undo', removed!.commit]);
	assert.match(await run(['memory', 'show', 'tide']), /The tide is high/);
});
