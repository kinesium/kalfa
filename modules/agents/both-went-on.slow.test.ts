// Both machines went on with the branch of one Task (ADR 0004): the list says so
// before a click, the refusal keeps what the other machine has and gives the
// command that joins the two, and once that ran the Task leaves the list here
// and the other machine takes the joined work in one step. Then what a machine
// says of its sessions and of code that it only took, and what a kalfa from
// before that reads of it.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { delimiter, join } from 'node:path';
import { test } from 'node:test';
import { parse } from 'yaml';
import { tempDir } from '../../test/helpers.ts';
import { named } from '../../test/request-fixtures.ts';
import { commit, git, statusOf, write } from '../sync/bundle-fixtures.ts';
import { says } from '../sync/code-fixtures.ts';
import { ABOUT_FILE, DOING_FILE, FORMAT_FILE, HELD_FILE, MACHINES, MANIFEST_FILE, SAME_FILE, STATE_FILE } from '../sync/machines.ts';
import { dropOldKept, THERE } from '../sync/kept-code.ts';
import { refusedRead } from '../sync/sync-fixtures.ts';
import { doing, type Place, section, stand, started, twoPlaces } from './continue-fixtures.ts';

// The session host of the machine that runs the tests is not asked.
const bin = tempDir();
writeFileSync(join(bin, 'booster'), "#!/bin/sh\necho '[]'\n", { mode: 0o755 });
process.env.PATH = `${bin}${delimiter}${process.env.PATH}`;

const read = (root: string, path: string) => readFileSync(join(root, path), 'utf8');
const theres = ({ app }: Place) => git(app, 'for-each-ref', '--format=%(refname)', THERE).split('\n').filter(Boolean);
const refusalOf = async (place: Place) => (await place.continues()).json.tasks![0]?.refused;

/** The last line of a refusal, in a shell of someone who has a name for git, in no checkout. */
function runs(message: string): void {
	const who = { GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' };
	execFileSync('sh', ['-c', message.split('\n').at(-1)!], { cwd: tempDir(), env: { ...process.env, ...who }, stdio: 'pipe' });
}

/** The click on `two` while the session on `one` works on; then both commit and close a Section. `edits`: what each has beside that, not committed. */
async function bothWentOn(edits: boolean) {
	const world = await twoPlaces();
	const { one, two } = world;
	const tree = await started(one);
	doing(one, 'one-worker', 'working');
	await two.lists();
	const came = await two.continues(['feat-x']);
	assert.equal(came.err, '');
	doing(two, came.json.session!.id, 'idle');
	const dir = two.treeOf();
	git(tree, 'commit', '-q', '-am', 'all of before');
	git(dir, 'commit', '-q', '-am', 'all of before, on two');
	commit(tree, { 'one.txt': 'made on one\n' }, 'on one');
	commit(dir, { 'two.txt': 'made on two\n' }, 'on two');
	if (edits) {
		write(tree, { 'b.txt': 'edited on one\n', 'new-one.txt': 'new on one\n' });
		git(tree, 'add', 'new-one.txt');
		write(dir, { 'made.txt': 'edited on two\n', 'new-two.txt': 'new on two\n' });
		git(dir, 'add', '-N', 'new-two.txt');
	}
	section(two, 'feat-x', dir, 'On two', 'what two says');
	doing(one, 'one-worker', 'idle');
	await one.leaves(tree);
	await two.leaves(dir);
	await one.leaves(tree);
	await two.synced({ ask: refusedRead });
	return { ...world, tree, dir };
}

for (const edits of [false, true]) {
	test(`both machines committed on one branch, ${edits ? 'with edits that are not committed on each' : 'and nothing more'}: the refusal's command joins the two, and the other machine takes the joined work in one step`, async () => {
		const { one, two, tree, dir } = await bothWentOn(edits);
		// Each machine knows it before a click, without the code of the other one.
		const own = `2 commits${edits ? ' and changes that are not committed (made.txt, new-two.txt)' : ''}`;
		assert.deepEqual(await refusalOf(two), {
			reason: 'both-went-on',
			message: `both machines went on with feat/x: here it has ${own}, which one does not have. This keeps what one has beside it, changes nothing else, and says how to join the two:\nkalfa agents continue feat-x`,
		});
		assert.equal((await refusalOf(one))!.reason, 'both-went-on');
		assert.deepEqual([theres(one), theres(two)], [[], []]);

		const before = stand(two);
		const { code, json } = await two.continues(['feat-x']);
		assert.deepEqual([code, json.refused!.reason, stand(two)], [1, 'both-went-on', before]);
		const { message } = json.refused!;
		const ref = `${THERE}feat/x/one`;
		const merge = `git -C ${dir} merge --no-ff --no-edit ${ref}`;
		assert.equal(message, [
			`both machines went on with feat/x: here it has ${own}, which one does not have, and one has 2 commits${edits ? ' and edits' : ''} that are not here.`,
			`What one has is kept in this repository under ${ref}, for 30 days or until it is joined. This joins the two:`,
			edits ? `git -C ${dir} commit -a -m Edits\\ before\\ the\\ join\\ with\\ one && ${merge}` : merge,
		].join('\n'));
		assert.deepEqual(await refusalOf(two), json.refused, 'the list says the same from now on');
		assert.equal((await two.continues(['feat-x'])).json.refused!.message, message, 'so does another click');

		// What the other machine has is safe from git's clean-up, however hard that one is.
		git(two.app, 'reflog', 'expire', '--expire=now', '--expire-unreachable=now', '--all');
		git(two.app, 'gc', '-q', '--prune=now');
		assert.equal(git(two.app, 'show', `${ref}:one.txt`), 'made on one');
		dropOldKept(two.app);
		assert.deepEqual(theres(two), [ref]);

		runs(message);
		assert.deepEqual(statusOf(dir), []);
		assert.deepEqual(['one.txt', 'two.txt', 'a.txt'].map((path) => read(dir, path)), ['made on one\n', 'made on two\n', 'one\ntwo, edited\nthree\n']);
		if (edits) assert.deepEqual(['made.txt', 'b.txt', 'new-one.txt', 'new-two.txt'].map((path) => read(dir, path)), ['edited on two\n', 'edited on one\n', 'new on one\n', 'new on two\n']);
		assert.deepEqual((await two.continues()).json.tasks, [], 'at once, before anything looked at the checkout');
		assert.equal((await two.continues(['feat-x'])).json.how, 'here');
		await two.leaves(dir);
		assert.deepEqual([(await two.continues()).json.tasks, theres(two)], [[], []]);

		const [item] = await one.lists();
		assert.deepEqual([item!.refused, item!.code!.state], [undefined, 'comes']);
		const back = await one.continues(['feat-x']);
		assert.equal(back.err, '');
		assert.deepEqual([back.json.how, back.json.session, back.json.code!.kept], ['went-on', named('one-worker'), undefined], 'the joined work has all that was here');
		assert.deepEqual([git(tree, 'rev-parse', 'HEAD'), read(tree, 'two.txt'), read(tree, 'one.txt')], [git(dir, 'rev-parse', 'HEAD'), 'made on two\n', 'made on one\n']);
		assert.deepEqual(statusOf(tree), ['?? mine.txt']);
		await one.leaves(tree);
		const [there] = await two.lists();
		assert.deepEqual([there!.from.machine, there!.code, there!.refused], ['one', { state: 'none', same: true }, undefined]);
	});
}

test('a join that git stops in the middle is named as that, and the list is free again when it is done', async () => {
	const { two, dir, one, tree } = await bothWentOn(false);
	commit(tree, { 'two.txt': 'another text\n' }, 'the same file');
	await one.leaves(tree);
	await two.lists();
	const { message } = (await two.continues(['feat-x'])).json.refused!;
	assert.throws(() => runs(message));
	const unfinished = { reason: 'changes-here', message: `${dir} has an unfinished merge; end it there first` };
	assert.deepEqual([await refusalOf(two), (await two.continues(['feat-x'])).json.refused], [unfinished, unfinished]);
	write(dir, { 'two.txt': 'of both\n' });
	git(dir, 'commit', '-q', '-am', 'joined');
	assert.deepEqual((await two.continues()).json.tasks, []);
	await two.leaves(dir);
	await one.lists();
	assert.equal((await one.continues(['feat-x'])).err, '');
	assert.equal(read(tree, 'two.txt'), 'of both\n');
});

test('edits alone here, and newer code there: the command in the refusal joins them too', async () => {
	const { one, two } = await twoPlaces();
	const tree = await started(one);
	await two.lists();
	assert.equal((await two.continues(['feat-x'])).err, '');
	const dir = two.treeOf();
	commit(dir, { 'two.txt': 'made on two\n' }, 'on two');
	await two.leaves(dir);
	write(tree, { 'b.txt': 'edited since\n' });
	await one.leaves(tree);
	await one.lists();
	const { reason, message } = (await one.continues(['feat-x'])).json.refused!;
	assert.equal(reason, 'changes-here');
	assert.match(message, /has changes of its own that are not committed: a\.txt, b\.txt, staged\.txt; and two has 1 commit and edits that are not here\./);
	runs(message);
	assert.deepEqual((await one.continues()).json.tasks!.map(({ code, refused }) => [code!.state, refused]), [['none', undefined]], 'the Task is still on two, and its code is all here');
	assert.equal((await one.continues(['feat-x'])).json.how, 'went-on');
	assert.deepEqual([read(tree, 'two.txt'), read(tree, 'b.txt')], ['made on two\n', 'edited since\n']);
});

test('the code of the other machine is kept for 30 days from the last click', async () => {
	const { two } = await bothWentOn(false);
	const days = (n: number) => new Date(Date.now() + n * 24 * 3_600_000);
	await two.continues(['feat-x']);
	dropOldKept(two.app, days(29));
	assert.equal(theres(two).length, 1);
	dropOldKept(two.app, days(31));
	assert.deepEqual(theres(two), []);
	assert.match((await refusalOf(two))!.message, /\nkalfa agents continue feat-x$/, 'the next click brings it again');
});

test('a machine says what the session of a Task does, sends nothing while that stays, and says when it has the same code as the other one', async () => {
	const { one, two, bare } = await twoPlaces();
	const tree = await started(one);
	const commitOf = () => git(bare, 'rev-parse', `${MACHINES}one`);
	for (const now of ['idle', 'working', 'asking'] as const) {
		doing(one, 'one-worker', now);
		await one.leaves(tree);
		const sent = commitOf();
		await one.leaves(tree);
		assert.equal(commitOf(), sent, 'nothing changed, so nothing went out');
		const { from } = (await two.lists())[0]!;
		assert.deepEqual([from.inWork, from.session], [true, { ...named('one-worker'), state: now }]);
	}
	const note = (await two.continues(['feat-x'])).json.notes![0];
	assert.equal(note, 'one said last that a worker on Task feat-x (app) waits there for the answer to a question; what it does from now on does not come here by itself');
	// A host that does not say it.
	doing(one, 'one-worker', undefined);
	await one.leaves(tree);

	const dir = two.treeOf();
	await two.leaves(dir);
	assert.deepEqual((await one.lists())[0]!.code, { state: 'none', same: true });
	write(tree, { 'b.txt': 'edited since\n' });
	await one.leaves(tree);
	assert.deepEqual((await one.continues()).json.tasks![0]!.code, { state: 'none' }, 'the code here is another one now');
});

/** The keys of each file that a kalfa from before 2026-12-26 reads: it refuses the whole file for one that it does not know. */
const OLD_KEYS: Record<string, readonly string[]> = {
	[FORMAT_FILE]: ['format', 'knows'],
	[STATE_FILE]: ['schema', 'machine', 'id', 'synced', 'prompt', 'sessions'],
	[MANIFEST_FILE]: ['schema', 'project', 'branch', 'head', 'head-at', 'commits', 'base', 'edits', 'task', 'from', 'made', 'untracked', 'left-out'],
	[HELD_FILE]: ['schema', 'project', 'branch', 'task'],
};
const OLD_SESSION = ['role', 'host', 'id', 'project', 'task', 'threads'];

test('an older kalfa reads each file that it knows as before, and what is new stands in files that it passes over', async () => {
	const { one, two, bare, dir, tree } = await bothWentOn(true);
	runs((await two.continues(['feat-x'])).json.refused!.message);
	await two.leaves(dir);
	await one.lists();
	assert.equal((await one.continues(['feat-x'])).err, '');
	await one.leaves(tree);
	const found = new Set<string>();
	for (const name of ['one', 'two']) {
		for (const path of git(bare, 'ls-tree', '-r', '--name-only', `${MACHINES}${name}`).split('\n')) {
			const file = path.split('/').at(-1)!;
			found.add(file);
			const known = OLD_KEYS[file];
			if (!known) continue;
			const text = parse(git(bare, 'cat-file', 'blob', `${MACHINES}${name}:${path}`)) as Record<string, unknown> & { sessions?: object[] };
			assert.deepEqual([Object.keys(text), ...(text.sessions ?? []).map((session) => Object.keys(session))].flat().filter((key) => ![...known, ...OLD_SESSION].includes(key)), [], path);
		}
	}
	assert.deepEqual([...found].filter((file) => !OLD_KEYS[file]).sort(), [ABOUT_FILE, DOING_FILE, SAME_FILE]);

	// And the other way: from a machine that says neither, or in a way that is not known here, nothing is missed.
	says(bare, 'one', DOING_FILE, /^schema: 1$/m, 'schema: 2');
	const [item] = await two.lists();
	assert.deepEqual([item!.from.inWork, item!.from.session, item!.refused], [true, named('one-worker'), undefined]);
});
