// One Task (ADR 0008): its live part above the Sections, any number of branches,
// the session that holds it without one, a folder outside git, and a repository
// whose origin moves.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { main } from '../src/cli/main.ts';
import { registryPath } from '../src/core/agents.ts';
import { projectKey, projectLayerOfKey } from '../src/core/memory/home.ts';
import { memoryHome } from '../src/core/memory/homes.ts';
import { LIVE_MAX } from '../src/core/task-live.ts';
import { captureIo, gitRepo, seedRecord, tempDir } from './helpers.ts';

function machine() {
	const env = { HOME: tempDir(), PATH: process.env.PATH, KALFA_HARNESS: 'reef' };
	const run = async (cwd: string, line: string | string[], { stdin = '', session = 's1' }: { stdin?: string; session?: string } = {}) => {
		const io = captureIo(cwd, { ...env, KALFA_HARNESS_SESSION: session }, stdin);
		const code = await main(typeof line === 'string' ? line.split(' ') : line, io);
		return { code, out: io.stdout.join('\n'), err: io.stderr.join('\n') };
	};
	const ok = async (...args: Parameters<typeof run>) => {
		const { code, out, err } = await run(...args);
		assert.equal(code, 0, `${args[1]}: ${err}`);
		return out;
	};
	const start = (cwd: string, goal: string, more = '', session = 's1') => ok(cwd, ['planner', 'task', 'start', goal, '--done-when', 'it holds', ...more.split(' ').filter(Boolean)], { session });
	const shown = async (cwd: string, session = 's1') => JSON.parse(await ok(cwd, 'planner task show --json', { session })).task;
	const event = async (cwd: string, fields: object, session = 's1') => JSON.parse(await ok(cwd, 'setup event', { stdin: JSON.stringify({ protocol: 1, harness: 'reef', can: ['context-injection'], cwd, sessionId: session, ...fields }) }));
	return { env, run, ok, start, shown, event };
}

const git = (root: string, ...args: string[]) => execFileSync('git', ['-C', root, '-c', 'user.name=t', '-c', 'user.email=t@localhost', '-c', 'commit.gpgsign=false', ...args], { stdio: 'pipe' });

function repository(): string {
	const root = gitRepo({ '.gitignore': '.kalfa/\n' });
	git(root, 'commit', '-q', '--allow-empty', '-m', 'first');
	return root;
}

test('the live part is replaced part by part, ticked step by step, and loads into each session of the Task', async () => {
	const { run, ok, start, shown, event } = machine();
	const repo = repository();
	await start(repo, 'Build the wall');
	await ok(repo, 'planner task update', { stdin: '**Steps:**\n- [x] Dig\n- [ ] Lay the\n  stones\n**Decisions:** Stone, not brick, because of the frost.\n**Questions:** Which gate?\n' });
	assert.match(await ok(repo, 'planner task step 2'), /2 of 2 done$/);
	assert.match(await ok(repo, ['planner', 'task', 'step', '--add', 'Paint it']), /2 of 3 done; next is 3\. Paint it/);
	await ok(repo, 'planner task update', { stdin: '**Questions:** none\n**Files:** - wall.md\n' });
	const { live, next } = await shown(repo);
	assert.deepEqual(live, { steps: [{ text: 'Dig', done: true }, { text: 'Lay the stones', done: true }, { text: 'Paint it', done: false }], decisions: 'Stone, not brick, because of the frost.', files: '- wall.md' });
	assert.equal(next, 'Paint it');
	const { context } = await event(repo, { event: 'session.start', source: 'startup' });
	assert.match(context.join('\n'), /build-the-wall: Build the wall[^]*Steps \(2 of 3 done\):\n {2}- \[x\] Dig[^]*Decisions that hold:\n {2}Stone, not brick/);
	assert.match(await ok(repo, 'planner task show --brief'), /Steps \(2 of 3 done\)[^]*Next: Paint it$/);

	assert.match((await run(repo, 'planner task step 9')).err, /has 3 steps, and no step 9/);
	assert.match((await run(repo, 'planner task update', { stdin: '**Mood:** good\n' })).err, /unknown part \*\*Mood:\*\*/);
	assert.match((await run(repo, 'planner task update', { stdin: `**Notes:** ${'x'.repeat(LIVE_MAX)}\n` })).err, /at most 8000 characters, and this one has \d+; shorten Notes/);
	assert.equal((await run(repo, 'planner task update')).code, 2, 'nothing to change is a wrong call');
});

test('a text with a line that reads as a heading or a part comes back as it was, from the live part, a Section and the close', async () => {
	const { ok, start, shown } = machine();
	const repo = repository();
	await start(repo, 'Build the wall');
	const lines = '## What it said\n## Section: No\n\\## Close\n### Deeper';
	await ok(repo, 'planner task update', { stdin: `**Notes:** Seen:\n${lines}\n` });
	assert.equal((await shown(repo)).live.notes, `Seen:\n${lines}`);
	await ok(repo, ['planner', 'section', 'close', 'Dig\n## Close'], { stdin: `**Done:** Dug:\n${lines}\n**Next:** Lay it\n` });
	await ok(repo, 'planner task update', { stdin: '**Questions:** Which gate?\n' });
	await ok(repo, 'planner task close', { stdin: `**Done:** All:\n${lines}\n**Done when:** holds — it stands\n` });
	const { live, sections, close } = JSON.parse(await ok(repo, 'planner task show --task build-the-wall --json')).task;
	const textIn = (parts: { name: string; text: string }[], wanted: string) => parts.find(({ name }) => name === wanted)?.text;
	assert.deepEqual([live.notes, live.questions], [`Seen:\n${lines}`, 'Which gate?']);
	assert.deepEqual([sections.length, sections[0].title, textIn(sections[0].parts, 'Done')], [1, 'Dig ## Close', `Dug:\n${lines}`]);
	assert.equal(textIn(close, 'Done'), `All:\n${lines}`);
});

test('a Task on the default branch has none and is held by its session; a branch of an open Task comes first, and the lines go on with the next session', async () => {
	const { run, ok, start, shown, event } = machine();
	const repo = repository();
	await start(repo, 'Look at the tide');
	assert.deepEqual((await shown(repo)).branches, []);
	assert.match((await run(repo, 'planner task show --json', { session: 's2' })).err, /this session has no Task here; start one with: .* or name one with --task <id>/, 'another session has none');
	git(repo, 'checkout', '-q', '-b', 'feat/wall');
	assert.equal((await shown(repo)).id, 'look-at-the-tide', 'a branch that no Task has');
	await start(repo, 'Build the wall', '--branch feat/wall --branch fix/gate', 's2');
	assert.deepEqual([(await shown(repo)).id, (await shown(repo)).branches], ['feat-wall', ['feat/wall', 'fix/gate']]);
	git(repo, 'checkout', '-q', '-b', 'fix/gate');
	assert.equal((await shown(repo, 's3')).id, 'feat-wall', 'its second branch');
	assert.match((await run(repo, ['planner', 'task', 'start', 'Again', '--done-when', 'x'])).err, /'feat-wall' is open on this branch already/);
	await ok(repo, 'planner task update --add-branch docs/wall --remove-branch feat/wall --done-when it&stands');
	assert.deepEqual((await shown(repo)).branches, ['fix/gate', 'docs/wall']);

	git(repo, 'checkout', '-q', '-b', 'elsewhere');
	await ok(repo, 'planner task switch feat-wall', { session: 's4' });
	assert.equal((await shown(repo, 's4')).id, 'feat-wall');
	await event(repo, { event: 'session.start', source: 'handoff', continues: 's4' }, 's5');
	assert.equal((await shown(repo, 's5')).id, 'feat-wall', 'the session that goes on for it');
	const { tasks } = JSON.parse(await ok(repo, 'planner task list --json'));
	assert.deepEqual(tasks.find(({ id }: { id: string }) => id === 'feat-wall').sessions.map(({ host, id }: Record<string, string>) => `${host} ${id}`).slice(0, 2).sort(), ['reef s4', 'reef s5']);
});

test('a Task that a session takes on by its name is its own until another branch is checked out', async () => {
	const { ok, start, shown } = machine();
	const repo = repository();
	git(repo, 'checkout', '-q', '-b', 'feat/wall');
	await start(repo, 'Build the wall');
	await start(repo, 'Look at the tide', '--no-branch', 's2');
	assert.match(await ok(repo, 'planner task switch look-at-the-tide'), /^This session works on Task look-at-the-tide now\.\n\nTask look-at-the-tide: Look at the tide/);
	assert.equal((await shown(repo)).id, 'look-at-the-tide', 'not that of the branch');
	await ok(repo, 'planner task update --task feat-wall --goal Build&it');
	assert.equal((await shown(repo)).id, 'look-at-the-tide', 'also after a word on another Task');
	await ok(repo, 'planner task update --goal Look&twice');
	assert.equal((await shown(repo)).goal, 'Look&twice');
	const { tasks } = JSON.parse(await ok(repo, 'planner task list --json'));
	assert.deepEqual(tasks.map(({ id, sessions }: { id: string; sessions: { id: string }[] }) => [id, sessions.map((session) => session.id)]).sort(), [['feat-wall', []], ['look-at-the-tide', ['s1', 's2']]]);
	git(repo, 'checkout', '-q', '-b', 'fix/gate');
	await ok(repo, 'planner task update --task feat-wall --add-branch fix/gate');
	assert.equal((await shown(repo)).id, 'feat-wall', 'the Task of the branch that is checked out now');
});

test('a closed Task opens again with its close as a Section', async () => {
	const { ok, start, shown } = machine();
	const repo = repository();
	await start(repo, 'Build the wall', '--task wall');
	await ok(repo, 'planner task close --task wall', { stdin: '**Done:** all\n**Done when:** holds — it stands\n' });
	await ok(repo, 'planner task reopen --task wall');
	const { status, sections, closed } = await shown(repo);
	assert.deepEqual([status, closed, sections.length, sections[0].parts.map(({ name }: { name: string }) => name)], ['open', undefined, 1, ['Done', 'Found']]);
	await ok(repo, 'planner task close', { stdin: '**Done when:** holds — again\n' });
});

test('a folder outside git is a project from its first Task on, and the folders below it are in it', async () => {
	const { run, start, shown, event } = machine();
	const folder = tempDir();
	mkdirSync(join(folder, 'photos'));
	assert.match((await run(folder, 'planner task list')).err, /not in a git repository/);
	assert.match((await event(folder, { event: 'session.start', source: 'startup' })).context.join(), /^Tasks \(kalfa planner\): start one/);
	await start(folder, 'Sort the photos');
	assert.equal((await shown(join(folder, 'photos'))).goal, 'Sort the photos');
	assert.match((await event(folder, { event: 'session.start', source: 'startup' })).context.join(), /Sort the photos/);
	assert.notEqual(projectKey(folder), projectKey(tempDir()));
});

test('the memory of a repository moves along when its origin does, with its Agent', async () => {
	const { env, event } = machine();
	const repo = repository();
	git(repo, 'remote', 'add', 'origin', 'git@github.com:old/app.git');
	const home = memoryHome(env);
	seedRecord(projectLayerOfKey(home, 'github.com/old/app'), 'tide', { type: 'fact', summary: 'The tide is high.' });
	execFileSync('sh', ['-c', `printf 'schema: 1\\nagents:\\n  app:\\n    store: github.com/old/app\\n  other:\\n    store: github.com/old/app-two\\n' > '${registryPath(home)}'`]);
	const start = async () => (await event(repo, { event: 'session.start', source: 'startup' })).notice.join('\n');
	assert.doesNotMatch(await start(), /moved/);
	git(repo, 'remote', 'set-url', 'origin', 'https://github.com/New/App.git');
	assert.match(await start(), /the origin of this repository moved from github\.com\/old\/app to github\.com\/new\/app; its memory moved along/);
	assert.ok(existsSync(join(projectLayerOfKey(home, 'github.com/new/app').dir, 'tide.md')) || existsSync(join(projectLayerOfKey(home, 'github.com/new/app').dir, 'records', 'tide.md')));
	assert.equal(existsSync(projectLayerOfKey(home, 'github.com/old/app').dir), false);
	assert.match(readFileSync(registryPath(home), 'utf8'), /store: github\.com\/new\/app\n {2}other:\n {4}store: github\.com\/old\/app-two/);
	assert.doesNotMatch(await start(), /moved/, 'once');
});

test('the Tasks of every project are one list for a screen, and one that nobody meant goes away', async () => {
	const { ok, start, event } = machine();
	const [one, two] = [repository(), repository()];
	for (const [n, root] of [one, two].entries()) {
		git(root, 'remote', 'add', 'origin', `git@github.com:o/app-${n}.git`);
		await event(root, { event: 'session.start', source: 'startup' });
		await start(root, `Work ${n}`);
	}
	await ok(one, 'planner task close --task work-0', { stdin: '**Done when:** holds — so\n' });
	const all = async (...more: string[]) => JSON.parse(await ok(one, ['planner', 'task', 'list', '--all', '--json', ...more])).tasks.map(({ project, folder, id }: Record<string, string>) => [project, folder, id]);
	assert.deepEqual(await all(), [['github.com/o/app-0', one, 'work-0'], ['github.com/o/app-1', two, 'work-1']]);
	assert.deepEqual(await all('--open'), [['github.com/o/app-1', two, 'work-1']]);
	await ok(two, 'planner task remove work-1');
	assert.deepEqual(await all('--open'), []);
});
