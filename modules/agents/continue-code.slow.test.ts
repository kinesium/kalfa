// The field `code` of `kalfa agents continue --json`, on two machines: the code
// there that no entry of the Tasks shows, and its command, which brings just
// that code from any folder.
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { delimiter, join } from 'node:path';
import { test } from 'node:test';
import type { CodeElsewhereJson } from './json.ts';
import { main } from '../../src/cli/main.ts';
import { KalfaError } from '../../src/core/errors.ts';
import { captureIo, tempDir } from '../../test/helpers.ts';
import { named } from '../../test/request-fixtures.ts';
import { commit, git, write } from '../sync/bundle-fixtures.ts';
import { codeThere } from '../sync/api.ts';
import { cloneAs, says } from '../sync/code-fixtures.ts';
import { MACHINES, MANIFEST_FILE } from '../sync/machines.ts';
import { APP, opens, type Place, started, task, twoPlaces } from './continue-fixtures.ts';

const OTHER = 'github.com/o/other';

// The session host of the machine that runs the tests is not asked: this one has the projects of the file.
const bin = tempDir();
const projects = join(bin, 'projects.json');
writeFileSync(projects, '{"projects":[]}');
writeFileSync(join(bin, 'booster'), `#!/bin/sh\ncase "$*" in *project*) cat '${projects}' ;; *) echo '[]' ;; esac\n`, { mode: 0o755 });
process.env.PATH = `${bin}${delimiter}${process.env.PATH}`;

const read = (root: string, path: string) => readFileSync(join(root, path), 'utf8');

type Continues = Parameters<Place['continues']>[1];

/** Both lists as they are now, the Tasks by their ids. */
async function both(place: Place, more?: Continues): Promise<{ tasks: string[]; code: CodeElsewhereJson[]; problems: string[] }> {
	const { json, err, code } = await place.continues([], more);
	assert.equal(code, 0, err);
	return { tasks: json.tasks!.map(({ id }) => id).sort(), code: json.code as unknown as CodeElsewhereJson[], problems: json.problems! };
}

/** The same after a sync. */
async function listed(place: Place): ReturnType<typeof both> {
	await place.lists();
	return both(place);
}

const branches = (code: readonly CodeElsewhereJson[]) => code.map(({ branch }) => branch).sort();

test('edits by hand and the code of a closed Task are in code, the newest first; that of an open Task is in its entry alone', async () => {
	const { one, two } = await twoPlaces();
	await started(one);
	task(one, 'over', { branch: 'over', status: 'closed', closed: '2026-12-30', starter: named('one-main') });
	const over = one.worktree('over');
	commit(over, { 'over.txt': 'x\n' }, 'the last commit');
	await one.leaves(over);
	write(one.app, { 'b.txt': 'edited by hand\n', 'mine.txt': 'not known\n' });
	await one.leaves();
	const { tasks, code, problems } = await listed(two);
	assert.deepEqual([tasks, code.map(({ branch }) => branch), problems], [['feat-x'], ['main', 'over'], []]);
	const { from: { synced, said, ...from }, code: { made, ...comes }, ...rest } = code[0]!;
	assert.ok(Date.parse(synced!) && Date.parse(said!) && Date.parse(made!));
	assert.deepEqual([rest, from, comes], [
		{ project: APP, branch: 'main', folder: two.app, command: `kalfa sync pickup main --project ${APP}` },
		{ machine: 'one' },
		{ state: 'comes', commits: 0, edits: true, files: 1, untracked: 1, leftOut: 0 },
	]);
	assert.deepEqual([code[1]!.code.commits, code[1]!.code.edits], [1, false]);
});

test('code of an open Task that names no branch, and a second code of one Task, are in no entry of the Tasks, so they are in code', async () => {
	const { one, two } = await twoPlaces();
	const tree = await started(one, { branch: undefined, branches: ['feat/x', 'feat/more'] });
	const more = one.worktree('feat/more');
	write(more, { 'key.txt': `-----BEGIN OPENSSH ${'PRIVATE'} KEY-----\n${'b3BlbnNzaC1rZXktdjEAAAAA'.repeat(6)}\n-----END OPENSSH ${'PRIVATE'} KEY-----\n` });
	git(more, 'add', 'key.txt');
	await one.leaves(more);
	// The code names the Task, whose record names the branch no more.
	const loose = one.worktree('loose');
	task(one, 'loose', { branch: 'loose', starter: named('one-main') });
	write(loose, { 'b.txt': 'of the Task with no branch\n' });
	await one.leaves(loose);
	task(one, 'loose', { starter: named('one-main'), session: named('w1') });
	await one.synced();
	const { tasks, code } = await listed(two);
	assert.deepEqual([tasks, branches(code)], [['feat-x', 'loose'], ['feat/more', 'loose']]);
	assert.equal(codeThere(two.env).find(({ bundle }) => bundle?.branch === 'loose')!.bundle!.task, 'loose');
	const held = code.at(-1)!;
	const { from, ...rest } = held;
	assert.deepEqual(rest, { project: APP, branch: 'feat/more', folder: two.app, code: { state: 'held', why: 'the secret scan stopped it, and kalfa sync away there says where' } }, 'nothing can come, so it has no command');
	assert.equal(from.machine, 'one');

	// The Task shows its held code when no other comes, and what is on no branch is of no Task.
	git(tree, 'checkout', '-q', '--detach');
	await one.leaves(tree);
	const after = await listed(two);
	assert.deepEqual(after.code.filter(({ code: { state } }) => state === 'held').map(({ branch, command }) => [branch, command]), [[undefined, undefined]]);
});

test('a session host that does not answer loses no code, and says so where the clone is not known without it', async () => {
	const { one, two } = await twoPlaces();
	await started(one);
	write(one.app, { 'b.txt': 'edited by hand\n' });
	await one.leaves();
	await listed(two);
	const no = () => { throw new KalfaError('booster: no core runs'); };
	const silent = { host: { ...two.host, sessions: no, folderOf: no } };
	const { tasks, code: [entry, ...others] } = await both(two, silent);
	assert.deepEqual(tasks, ['feat-x']);
	assert.deepEqual([others, entry!.branch, 'folder' in entry!, entry!.command], [[], 'main', false, `kalfa sync pickup main --project ${APP}`]);
	assert.deepEqual([entry!.refused!.reason, /no core runs/.test(entry!.refused!.message)], ['no-host', true]);
	delete two.folders[APP];
	const [unknown] = (await both(two)).code;
	assert.deepEqual([unknown!.refused!.reason, 'folder' in unknown!], ['no-checkout', false]);
	const [without] = (await both(two, { host: null })).code;
	assert.equal(without!.refused!.reason, 'no-checkout');
});

test('what would refuse the command is known before: a session at work in the checkout, work on both machines, and two checkouts there', async () => {
	const { one, two, origin } = await twoPlaces();
	write(one.app, { 'b.txt': 'edited by hand\n' });
	await one.leaves();
	opens(two, 'two-main', two.app, { role: 'main', doing: 'working' });
	const refusedOf = async () => (await listed(two)).code.map(({ refused }) => refused);
	const [inUse] = await refusedOf();
	assert.deepEqual([inUse!.reason, inUse!.message.startsWith(`booster session two-main (main) works in ${two.app}, so nothing was changed there`)], ['checkout-in-use', true]);
	two.sessions.splice(0);
	assert.deepEqual(await refusedOf(), [undefined]);

	commit(two.app, { 'two.txt': 'x\n' }, 'on two');
	const [wentOn] = await refusedOf();
	assert.deepEqual([wentOn!.reason, wentOn!.message.split('\n').at(-1)], ['both-went-on', `kalfa sync pickup main --project ${APP}`]);
	git(two.app, 'reset', '-q', '--hard', 'HEAD^');

	const second = cloneAs(origin, 'git@github.com:o/app.git', join(one.env.HOME!, 'work', 'again', 'app'));
	write(second, { 'a.txt': 'edited in another clone\n' });
	await one.leaves(second);
	const words = 'one has unfinished code of \'main\' in more than one checkout, each on the branch main; push the work there, or keep it in one of them';
	assert.deepEqual(await refusedOf(), [{ reason: 'code-on-two', message: words }, { reason: 'code-on-two', message: words }]);
});

test('code that cannot be read here is a problem of the list, since it does not say its project', async () => {
	const { one, two, bare } = await twoPlaces();
	write(one.app, { 'b.txt': 'edited by hand\n' });
	await one.leaves();
	says(bare, 'one', MANIFEST_FILE, /^schema: 1$/m, 'schema: 2');
	const { code, problems } = await listed(two);
	assert.deepEqual([code, problems.length], [[], 1]);
	assert.match(problems[0]!, /^Unfinished code on one cannot be read here: bundle\.yaml/);
});

test('the command as it stands brings its code from a folder outside of the project, with the same branch in a second project and on a third machine', async () => {
	const { one, two, place, origin, bare } = await twoPlaces();
	const cloneOther = ({ env }: Place) => cloneAs(origin, 'git@github.com:o/other.git', join(env.HOME!, 'work', 'other'));
	const [otherOne, otherTwo] = [cloneOther(one), cloneOther(two)];
	two.folders[OTHER] = otherTwo;
	write(one.app, { 'b.txt': 'by hand in app\n' });
	write(otherOne, { 'b.txt': 'by hand in other\n' });
	await one.leaves();
	await one.leaves(otherOne);
	const three = place('three');
	await three.synced();
	write(three.app, { 'b.txt': 'by hand on three\n' });
	await three.leaves();

	const { tasks, code } = await listed(two);
	assert.deepEqual([tasks, code.map(({ command, refused }) => [command, refused])], [[], [
		[`kalfa sync pickup main --project ${APP} --from three`, undefined],
		[`kalfa sync pickup main --project ${OTHER}`, undefined],
		[`kalfa sync pickup main --project ${APP} --from one`, undefined],
	]]);

	writeFileSync(projects, JSON.stringify({ projects: [{ name: 'app', dir: two.app }, { name: 'other', dir: otherTwo }] }));
	const outside = join(two.env.HOME!, 'elsewhere');
	mkdirSync(outside);
	const sentBefore = git(bare, 'for-each-ref', `${MACHINES}two`);
	const io = captureIo(outside, two.env);
	const [program, ...args] = code[2]!.command!.split(' ');
	assert.equal(program, 'kalfa');
	assert.equal(await main(args, io), 0, io.stderr.join('\n'));
	assert.deepEqual([read(two.app, 'b.txt'), read(otherTwo, 'b.txt')], ['by hand in app\n', 'b\n']);
	// What it starts after has to end before the folders of the test go.
	for (const end = Date.now() + 30_000; git(bare, 'for-each-ref', `${MACHINES}two`) === sentBefore; await new Promise((resolve) => setTimeout(resolve, 50))) assert.ok(Date.now() < end, 'this machine says what it has now');
});
