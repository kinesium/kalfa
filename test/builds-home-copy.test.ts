import assert from 'node:assert/strict';
import { type ChildProcess, execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { copyHome } from '../src/core/builds/home-copy.ts';
import { commitHome } from '../src/core/memory/home.ts';
import { tempDir } from './helpers.ts';

const COPIES = 25;
const UPKEEP = `
while :; do : > .git/objects/maintenance.lock; rm -f .git/objects/maintenance.lock; done &
n=0
while :; do
	n=$((n + 1))
	for i in 1 2 3 4; do echo "$n $i" | git hash-object -w --stdin > /dev/null; done
	git repack -a -d -k -q
	git pack-refs --all
	git update-ref refs/upkeep/loose HEAD
	echo $n > repacks
done`;

const git = (dir: string, ...args: string[]): string => execFileSync('git', ['-C', dir, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const trialEnv = (): NodeJS.ProcessEnv => ({ HOME: tempDir(), PATH: process.env.PATH, GIT_ALLOW_PROTOCOL: 'none' });

function homeWithRecords(count: number): string {
	const home = join(tempDir(), 'memory');
	for (let n = 0; n < count; n++) commitHome(home, { write: [{ path: join(home, 'personal', `fact-${n}.md`), text: `fact ${n}\n` }] }, `fact ${n}`);
	return home;
}

function endUpkeep({ pid }: ChildProcess): void {
	process.kill(-pid!, 'SIGKILL');
}

async function until(holds: () => boolean, what: string): Promise<void> {
	for (const end = Date.now() + 20_000; !holds(); await sleep(20)) assert.ok(Date.now() < end, what);
}

test("a home is copied whole while git's upkeep takes its lock and repacks all the time", async () => {
	const home = homeWithRecords(5);
	const [head, log] = [git(home, 'rev-parse', 'HEAD'), git(home, 'log', '--name-only', '--format=%H')];
	const repacks = () => (existsSync(join(home, 'repacks')) ? Number(readFileSync(join(home, 'repacks'), 'utf8')) : 0);
	const upkeep = spawn('sh', ['-c', UPKEEP], { cwd: home, detached: true, stdio: 'ignore' });
	try {
		await until(() => repacks() > 0, 'the upkeep did not start');
		const before = repacks();
		for (let n = 0; n < COPIES; n++) {
			const to = join(tempDir(), 'memory');
			copyHome(home, to, trialEnv());
			assert.deepEqual([git(to, 'rev-parse', 'HEAD'), git(to, 'log', '--name-only', '--format=%H')], [head, log]);
			git(to, 'fsck', '--connectivity-only');
		}
		assert.ok(repacks() > before, 'no repack ended during the copies');
	} finally {
		endUpkeep(upkeep);
	}
});

test('the copy shows the work that the home shows, and what is written to it stays in it', () => {
	const home = homeWithRecords(2);
	writeFileSync(join(home, 'personal/fact-0.md'), 'by hand\n');
	writeFileSync(join(home, 'personal/new.md'), 'new\n');
	git(home, 'add', 'personal/new.md');
	const status = git(home, 'status', '--porcelain');
	const head = git(home, 'rev-parse', 'HEAD');
	const to = join(tempDir(), 'memory');
	copyHome(home, to, trialEnv());
	assert.equal(git(to, 'status', '--porcelain'), status);
	assert.equal(git(to, 'remote'), '');
	commitHome(to, { write: [{ path: join(to, 'personal/more.md'), text: 'more\n' }] }, 'more');
	assert.notEqual(git(to, 'rev-parse', 'HEAD'), head);
	assert.deepEqual([git(home, 'rev-parse', 'HEAD'), git(home, 'status', '--porcelain')], [head, status]);
	assert.equal(existsSync(join(home, 'personal/more.md')), false);
});

test('a merge that waits for a person waits in the copy too', () => {
	const home = homeWithRecords(1);
	writeFileSync(join(home, '.git/MERGE_HEAD'), `${git(home, 'rev-parse', 'HEAD')}\n`);
	const to = join(tempDir(), 'memory');
	copyHome(home, to, trialEnv());
	const write = () => commitHome(to, { write: [{ path: join(to, 'personal/more.md'), text: 'more\n' }] }, 'more');
	assert.throws(write, /has an unfinished merge/);
});

test('a home with no history, or with no commit in it yet, is copied', () => {
	const home = join(tempDir(), 'memory');
	mkdirSync(join(home, 'personal'), { recursive: true });
	writeFileSync(join(home, 'personal/fact.md'), 'a fact\n');
	const copyOf = () => {
		const to = join(tempDir(), 'memory');
		copyHome(home, to, trialEnv());
		assert.equal(readFileSync(join(to, 'personal/fact.md'), 'utf8'), 'a fact\n');
		return to;
	};
	assert.equal(existsSync(join(copyOf(), '.git')), false);
	git(home, 'init', '-q');
	assert.equal(git(copyOf(), 'status', '--porcelain'), '?? personal/');
});
