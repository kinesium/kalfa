// What `kalfa agents continue` refuses, on two machines: each reason once, with
// the same words in the list where they are known there, nothing changed, and
// the same step that goes on when what stood in the way is gone.
import assert from 'node:assert/strict';
import { readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { delimiter, join } from 'node:path';
import { test } from 'node:test';
import type { ContinueJson, ContinueReason } from './json.ts';
import { registryPath } from '../../src/core/agents.ts';
import { HostRefused, KalfaError } from '../../src/core/errors.ts';
import { HOME_FORMAT } from '../../src/core/memory/home-format.ts';
import { tryFileLock } from '../../src/core/memory/home-lock.ts';
import { tempDir } from '../../test/helpers.ts';
import { named } from '../../test/request-fixtures.ts';
import { putRecord } from '../../test/task-fixtures.ts';
import { commit, git, write } from '../sync/bundle-fixtures.ts';
import { cloneAs, says } from '../sync/code-fixtures.ts';
import { ABOUT_FILE, MANIFEST_FILE } from '../sync/machines.ts';
import { lockPath, mergeDir, pickupLockPath, writeStop } from '../sync/sync-folder.ts';
import { APP, opens, type Place, section, stand, started, task, twoPlaces } from './continue-fixtures.ts';

const bin = tempDir();
writeFileSync(join(bin, 'booster'), "#!/bin/sh\necho '[]'\n", { mode: 0o755 });
process.env.PATH = `${bin}${delimiter}${process.env.PATH}`;

type Continues = Parameters<Place['continues']>;

/** The step is refused for this reason and leaves all as it was. `listed`: the list says it before, in the same words. */
async function refuses(place: Place, reason: ContinueReason | 'other', words: RegExp, { args = ['feat-x'], more, listed = true }: { args?: Continues[0]; more?: Continues[1]; listed?: boolean } = {}): Promise<void> {
	const before = stand(place);
	const { code, json, err, sends } = await place.continues(args, more);
	assert.deepEqual([code, Object.keys(json), json.action], [1, ['schema', 'action', 'refused'], 'continue'], err);
	assert.equal(json.refused!.reason, reason, json.refused!.message);
	assert.match(json.refused!.message, words);
	assert.doesNotMatch(json.refused!.message, /Code bundle|\(s\)/, 'words of the design');
	assert.equal(err, json.refused!.message);
	assert.deepEqual([stand(place), sends], [before, []], reason);
	if (!listed) return;
	const [item] = (await place.continues([], more)).json.tasks!;
	assert.deepEqual(item!.refused, json.refused, `the list does not say ${reason}`);
}

test('a Task that is not to be found, is closed, is not on another machine, or is in two projects, and a machine that does not sync', async () => {
	const { one, two, origin } = await twoPlaces();
	await started(one);
	task(one, 'done-one', { branch: 'done-one', status: 'closed', closed: '2026-12-26', starter: named('one-main') });
	await one.leaves();
	await two.lists();
	await refuses(two, 'unknown-task', /^no Task feat-q in the Shared projects$/, { args: ['feat-q'], listed: false });
	await refuses(two, 'unknown-task', /^no Task feat-x of github\.com\/o\/other /, { args: ['feat-x', '--project', 'github.com/o/other'], listed: false });
	await refuses(two, 'closed', /^Task done-one is closed since 2026-12-26/, { args: ['done-one'], listed: false });
	task(two, 'own', { branch: 'own', starter: named('main', 'two') });
	await refuses(two, 'not-elsewhere', /^nothing of Task own is on another machine, and no session here works on it$/, { args: ['own'], listed: false });

	const other = cloneAs(origin, 'git@github.com:o/other.git', join(two.env.HOME!, 'work', 'other'));
	putRecord(other, { id: 'feat-x', header: { schema: 1, goal: 'Another one', status: 'open', started: '2026-12-26', branch: 'feat/x', starter: named('one-main') }, sections: [] }, two.env);
	await refuses(two, 'two-projects', /^Task feat-x is in more than one project: .*; name one with --project$/, { listed: false });
	assert.equal((await two.continues(['feat-x', '--project', APP])).err, '');

	const config = join(two.env.HOME!, '.config', 'kalfa', 'config.yaml');
	writeFileSync(config, 'schema: 1\nmachine: two\nmodules: [agents]\n');
	assert.deepEqual((await two.continues()).json, { schema: 2, syncs: false, tasks: [], code: [], problems: [] });
	const { code, json } = await two.continues(['feat-x']);
	assert.deepEqual([code, json.refused!.reason], [1, 'no-sync']);
});

test('a repository without an Agent, a clone or a place in the Project list, and a session host that does not answer or does not start', async () => {
	const { one, two } = await twoPlaces();
	await started(one);
	await two.lists();
	delete two.folders[APP];
	await refuses(two, 'no-checkout', /^github\.com\/o\/app is not cloned on this machine: clone it, and add it to booster's Project list$/);
	task(two, 'seen', { status: 'closed', closed: '2026-12-26' });
	await refuses(two, 'not-in-booster', /^github\.com\/o\/app is cloned here, in \S+app, and it is not in booster's Project list; add it there$/);
	two.folders[APP] = two.app;
	await refuses(two, 'no-host', /needs a session host with Agents/, { more: { host: null } });
	const silent = { ...two.host, sessions: () => { throw new KalfaError('booster list -json: no core runs'); } };
	await refuses(two, 'no-host', /^booster list -json: no core runs, so nothing was changed here$/, { more: { host: silent } });

	two.write({ [registryPath('').replace(/^\//, '')]: 'schema: 1\nagents:\n  infra:\n    store: github.com/o/infra\n' });
	await refuses(two, 'no-agent', /^no Agent owns github\.com\/o\/app/);
	two.write({ [registryPath('').replace(/^\//, '')]: `schema: 1\nagents:\n  work:\n    store: ${APP}\n` });

	// The code is here after this one, and the Task is not.
	const refused = await two.continues(['feat-x'], { host: { ...two.host, start: () => { throw new HostRefused('booster new: no terminal'); } } });
	assert.equal(refused.json.refused!.reason, 'not-started');
	assert.match(refused.json.refused!.message, /^booster could not start the worker session: booster new: no terminal\. Task feat-x is still one's, its code is in \S+feat-x, and the same step goes on from there$/);
	assert.deepEqual(two.record('feat-x').header.starter, named('one-main'));
	assert.deepEqual([(await two.continues(['feat-x'])).json.how, two.calls.length], ['started', 1]);
});

test('a checkout here that another session works in, or that has work of its own', async () => {
	const { one, two } = await twoPlaces();
	const tree = await started(one);
	await two.lists();
	assert.equal((await two.continues(['feat-x'])).code, 0);
	const dir = two.treeOf();
	commit(dir, { 'more.txt': 'made on two\n' }, 'a commit on two');
	await two.leaves(dir);
	await one.lists();

	// One whose own work is over still lives there until the user has seen its result, and is in no way.
	task(one, 'many-parts', { status: 'closed', closed: '2026-12-30', parts: [] });
	opens(one, 'finished', tree, { role: 'orchestrator', task: 'many-parts' });
	opens(one, 'stranger', tree, { task: 'feat-other' });
	await refuses(one, 'checkout-in-use', /^booster session stranger \(worker\) works in \S+feat-x, where Task feat-x would go on, and is not on this Task; end it first$/);
	one.sessions.pop();
	write(tree, { 'b.txt': 'edited since\n' });
	await refuses(one, 'changes-here', /has changes of its own/, { listed: false });
	git(tree, 'checkout', '-q', '--', 'b.txt');
	git(tree, 'stash', '-q');
	commit(tree, { 'late.txt': 'a commit since\n' }, 'a commit since');
	await refuses(one, 'both-went-on', /^both machines went on with feat\/x: here it has 1 commit, which two does not have, and two has 1 commit and edits that are not here\./);
	git(tree, 'reset', '-q', '--hard', 'HEAD^');
	git(tree, 'stash', 'pop', '-q', '--index');
	assert.equal((await one.continues(['feat-x'])).err, '');
});

test('code that did not go out, or that two machines have', async () => {
	const { one, two, place } = await twoPlaces();
	const tree = await started(one);
	await two.lists();

	// A Section that came before its code.
	commit(tree, { 'later.txt': 'x\n' }, 'a later commit');
	section(one, 'feat-x', tree, 'Later', 'still the rest');
	await one.synced();
	await two.synced();
	await refuses(two, 'code-held', /^the last Section closed on one at commit [0-9a-f]{12}, with 2 commits not pushed, and one has not sent them yet/, { listed: false });

	// Code that the scan or the state of the checkout keeps there.
	git(tree, 'checkout', '-q', '--detach');
	write(tree, { 'a.txt': 'y\n' });
	await one.leaves(tree);
	await two.lists();
	git(tree, 'checkout', '-q', 'feat/x');
	write(tree, { 'key.txt': `-----BEGIN OPENSSH ${'PRIVATE'} KEY-----\n${'b3BlbnNzaC1rZXktdjEAAAAA'.repeat(6)}\n-----END OPENSSH ${'PRIVATE'} KEY-----\n` });
	git(tree, 'add', 'key.txt');
	await one.leaves(tree);
	const [held] = await two.lists();
	assert.equal(held!.code!.state, 'held');
	assert.equal(held!.code!.why, 'the secret scan stopped it, and kalfa sync away there says where');
	await refuses(two, 'code-held', /^the code of Task feat-x did not go out from one, so the work would go on without it: the secret scan stopped it, and kalfa sync away there says where$/);
	git(tree, 'rm', '-q', '-f', 'key.txt');
	await one.leaves(tree);
	await two.lists();
	assert.equal((await two.continues(['feat-x'])).err, '');

	// A third machine took the code by hand, and both went on.
	const three = place('three');
	await three.synced();
	const third = three.worktree('feat/x');
	commit(third, { 'three.txt': 'x\n' }, 'by hand');
	await three.leaves(third);
	const dir = two.treeOf();
	commit(dir, { 'two.txt': 'x\n' }, 'on two');
	await two.leaves(dir);
	await one.lists();
	await refuses(one, 'code-on-two', /^three and two each have unfinished code of Task feat-x|^two and three each have unfinished code of Task feat-x/);
});

test('what a newer kalfa says of its code, or of itself, and the count of files that an older one does not give', async () => {
	const { one, two, bare } = await twoPlaces();
	await started(one);
	says(bare, 'one', ABOUT_FILE, /^files: 2$/m, 'files: many');
	const [item] = await two.lists();
	assert.deepEqual([item!.code!.state, 'files' in item!.code!, item!.refused], ['comes', false, undefined]);
	says(bare, 'one', MANIFEST_FILE, /^schema: 1$/m, 'schema: 2');
	assert.equal((await two.lists())[0]!.code!.state, 'unknown');
	await refuses(two, 'old-kalfa', /^what one says of its code cannot be read here, so the work could go on without it: bundle\.yaml/);
	says(bare, 'one', 'format.yaml', /^format: \d+$/m, `format: ${HOME_FORMAT + 1}`);
	const [{ from }] = (await two.lists()) as [ContinueJson];
	assert.deepEqual(from, { machine: 'one', said: from.said });
	await refuses(two, 'old-kalfa', /newer than this kalfa knows/);
	assert.match((await two.continues()).json.problems![0]!, /^Machine one: what it says of itself cannot be read here: /);
});

test('a sync that is at work, a remote that does not answer, and code that needs it', async () => {
	const { one, two, bare, origin } = await twoPlaces();
	const tree = await started(one);
	task(one, 'plain', { branch: 'plain', starter: named('one-main') });
	await one.leaves(tree);
	await two.lists();

	for (const [path, words] of [[lockPath(two.home), /^another sync is at work here/], [pickupLockPath(two.home), /^another run that brings work to this machine is still going on/]] as const) {
		const lock = tryFileLock(path)!;
		await refuses(two, 'busy', words, { more: { waitMs: 300 }, listed: false }).finally(() => lock.release());
	}

	const config = join(two.env.HOME!, '.config', 'kalfa', 'config.yaml');
	const settings = readFileSync(config, 'utf8');
	const ssh = join(bin, 'ssh');
	writeFileSync(ssh, "#!/bin/sh\necho 'ssh: connect to host git.test port 22: Network is unreachable' >&2\nexit 255\n", { mode: 0o755 });
	writeFileSync(config, settings.replace(bare, 'git@git.test:remote.git').replace(/^( *)remote: .*$/m, '$&\n$1key: /keys/memory'));
	await refuses(two, 'offline', /Network is unreachable/, { listed: false });
	// What is known here is enough for a Task whose code is all on origin.
	const plain = await two.continues(['plain']);
	assert.equal(plain.err, '');
	assert.match(plain.json.notes![0]!, /^the remote did not answer, so this goes on with what was known at the last sync: .*Network is unreachable/);
	writeFileSync(config, settings);
	rmSync(ssh);
	await two.synced();

	renameSync(origin, `${origin}.gone`);
	assert.equal((await two.continues(['feat-x'])).err, '', 'origin has nothing that is missing here');
	renameSync(`${origin}.gone`, origin);
});

test('a sync here that waits for a person: a remote that is not there, a merge, and a Shared home that is too new for this kalfa', async () => {
	const { one, two, bare } = await twoPlaces();
	await started(one);
	await one.leaves(one.treeOf());
	await two.lists();

	renameSync(bare, `${bare}.gone`);
	await two.continues(['feat-x']);
	await refuses(two, 'sync-blocked', /^this machine does not take in what the others sent: .*does not appear to be a git repository/);
	renameSync(`${bare}.gone`, bare);
	assert.equal((await two.lists())[0]!.refused, undefined, 'over with the next sync');

	git(two.home, 'worktree', 'add', '-q', '--detach', mergeDir(two.home));
	writeStop(two.home, { at: '2026-12-26T10:00:00.000Z', ours: 'a', theirs: 'b', files: [{ path: 'x.md', kind: 'conflict', why: 'both changed it' }] });
	await two.continues(['feat-x']);
	await refuses(two, 'sync-blocked', /^this machine does not take in what the others sent: a merge waits for a person: x\.md \(both changed it\)\nkalfa sync now shows both texts/);
	git(two.home, 'worktree', 'remove', '--force', mergeDir(two.home));
	rmSync(mergeDir(two.home), { recursive: true, force: true });
	assert.equal((await two.lists())[0]!.refused, undefined);

	writeFileSync(join(one.home, 'format.yaml'), `format: ${HOME_FORMAT + 1}\n`);
	git(one.home, 'commit', '-qam', 'a newer format');
	git(one.home, 'push', '-q', bare, 'HEAD:memory');
	await two.continues(['feat-x']);
	await refuses(two, 'old-kalfa', /^this machine does not take in what the others sent: .*upgrade kalfa/);
});
