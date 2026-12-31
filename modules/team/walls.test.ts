// The walls around an errand's session, tried with what the system has: what is
// shut is shut to every program, and the work goes on beside it.
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { basename, join } from 'node:path';
import { test } from 'node:test';
import { tempDir } from '../../test/helpers.ts';
import { whyNoWalls, writeStarter } from './walls.ts';

const missing = whyNoWalls(process.env);
// A machine of CI says there that it has them, so that a system without them does not pass in silence.
if (missing && process.env.KALFA_TEST_WALLS) throw new Error(missing);

/** A home with a project that is open for an errand, another one, and documents. */
function home() {
	const dir = tempDir();
	const [main, worktree, other, documents, bin] = ['projects/app', 'projects/app.worktrees/errand-1', 'projects/bank', 'Documents', 'bin'].map((name) => join(dir, name)) as [string, string, string, string, string];
	for (const folder of [join(main, '.git'), worktree, other, documents, bin]) mkdirSync(folder, { recursive: true });
	for (const folder of [main, other, documents, worktree]) writeFileSync(join(folder, 'file.txt'), basename(folder));
	// The harness of the test runs what it is given.
	writeFileSync(join(bin, 'castro'), '#!/bin/sh\neval "$1"\n');
	chmodSync(join(bin, 'castro'), 0o755);
	return { dir, main, worktree, other, documents, env: { ...process.env, PATH: `${bin}:${process.env.PATH}` } };
}

test('the harness starts under its own name, with its variables', () => {
	const { dir, env } = home();
	const program = writeStarter(join(dir, 'errand'), { harness: 'castro', env: { CASTRO_ACCOUNTS: "ben's" } });
	assert.equal(basename(program), 'castro');
	assert.equal(execFileSync(program, ['echo "$CASTRO_ACCOUNTS in $PWD"'], { env, cwd: dir, encoding: 'utf8' }), `ben's in ${dir}\n`);
});

test('what is shut can be neither read nor written, and the work goes on', { skip: missing }, async () => {
	const { dir, main, worktree, other, documents, env } = home();
	const socket = join(dir, 'host.sock');
	const host = createServer((connection) => connection.end()).listen(socket);
	await new Promise((done) => host.once('listening', done));
	const program = writeStarter(join(dir, 'errand'), { harness: 'castro', walls: { shut: [join(dir, 'projects'), documents, join(dir, 'not-there')], worktree, main, sockets: [socket] } });
	const run = (command: string) => spawnSync(program, [command], { env, cwd: worktree, encoding: 'utf8' });
	const works = (command: string, out: string) => assert.deepEqual([run(command).stdout, run(command).status], [out, 0], command);
	const fails = (command: string) => assert.notEqual(run(command).status, 0, command);

	works('cat file.txt', 'errand-1');
	works('echo new > new.txt && cat new.txt', 'new\n');
	works(`cat '${main}/file.txt'`, 'app');
	works(`echo ref > '${main}/.git/HEAD' && cat '${main}/.git/HEAD'`, 'ref\n');
	works('cd .. && cd errand-1 && pwd -P', `${worktree}\n`);
	works(`node -p 'require("fs").realpathSync(".")'`, `${worktree}\n`);
	assert.equal(run('ps -o pid= -p $$').status, 0);
	fails(`cat '${other}/file.txt'`);
	fails(`cat '${documents}/file.txt'`);
	fails(`echo mine > '${main}/file.txt'`);
	const connects = (path: string) => `node -e 'require("net").connect(process.argv[1]).on("connect", () => process.exit(0)).on("error", () => process.exit(1))' '${path}'`;
	assert.equal(spawnSync('sh', ['-c', connects(socket)]).status, 0);
	fails(connects(socket));
	assert.deepEqual([main, other, documents].map((folder) => readFileSync(join(folder, 'file.txt'), 'utf8')), ['app', 'bank', 'Documents']);
	host.close();
});
