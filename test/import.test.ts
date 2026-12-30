// `kalfa setup import` (docs/contract.md): what another program kept comes with
// its own times, once, and a dry run writes nothing.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { main } from '../src/cli/main.ts';
import { captureIo, gitRepo, tempDir } from './helpers.ts';

function machine() {
	const env = { HOME: tempDir(), PATH: process.env.PATH };
	const kalfa = async (cwd: string, args: string[], stdin = '') => {
		const io = captureIo(cwd, env, stdin);
		const code = await main(args, io);
		return { code, out: io.stdout.join('\n'), err: io.stderr.join('\n') };
	};
	const json = async (cwd: string, args: string[], stdin = '') => {
		const { code, out, err } = await kalfa(cwd, [...args, '--json'], stdin);
		assert.equal(code, 0, err);
		return JSON.parse(out);
	};
	return { env, kalfa, json };
}

function repository(): string {
	const root = gitRepo({ '.gitignore': '.kalfa/\n' });
	execFileSync('git', ['-C', root, 'remote', 'add', 'origin', 'git@github.com:Ana/Shop.git'], { stdio: 'pipe' });
	return root;
}

const DAY = '2026-11-02T09:30:00.000Z';
const LATER = '2026-11-05T17:00:00.000Z';

const documentOf = (shop: string, folder: string) => ({
	protocol: 1,
	from: 'reef',
	tasks: [
		{ folder: shop, id: 'fix-login', goal: 'People get in again', status: 'open', started: DAY, updated: LATER, branches: ['fix/login', 'fix/form'], steps: [{ text: 'Find it', done: true }, { text: 'Mend it\n  well', done: false }], decisions: 'Keep the form.', questions: 'Which browser?' },
		{ folder: shop, id: 'old', goal: 'The old page', status: 'closed', started: DAY, closed: LATER, result: 'Merged as #7' },
		{ folder, id: 'photos', goal: 'Sort the photos', status: 'open', started: DAY },
		{ project: 'github.com/ana/gone', id: 'gone', goal: 'Of another machine', status: 'open', started: DAY },
		{ folder: '/not/there', id: 'lost', goal: 'Lost', status: 'open', started: DAY },
	],
	rules: [{ id: 'plain-dashes', text: 'Write plain dashes\n\nThe terminal shows them.' }, { folder: shop, id: 'run-ci', text: `Run npm ci before the tests\n\n${'A stale install fails them. '.repeat(30)}` }],
	records: [{ folder: shop, id: 'form-posts-twice', summary: 'The form posts twice on Enter', body: 'Both handlers fire.', created: DAY }],
	notes: [{ folder: shop, id: 'dark-mode', title: 'A dark mode', words: 'A dark mode, as on the phone', state: 'inbox', made: DAY }, { id: 'tool', title: 'A new tool', state: 'done', made: DAY, result: 'Built' }],
});

test('what another program kept comes with its times, once, and a dry run writes nothing', async () => {
	const { env, kalfa, json } = machine();
	const [shop, folder] = [repository(), tempDir()];
	const document = JSON.stringify(documentOf(shop, folder));
	const memory = join(env.HOME, '.local/share/kalfa/memory');

	const trial = await kalfa(folder, ['setup', 'import', '--dry-run'], document);
	assert.match(trial.out, /^Import · reef · nothing was written\n\ngithub\.com\/ana\/gone +1 Task\ngithub\.com\/ana\/shop +2 Tasks, 1 rule, 1 Memory record, 1 Note\nlocal\/\S+ +1 Task\npersonal +1 rule, 1 Note\n\nWhat cannot come\nTask lost +its folder \/not\/there is not there/);
	assert.equal(existsSync(memory), false);
	assert.equal(existsSync(join(folder, '.kalfa')), false);

	const { added, there, left } = await json(folder, ['setup', 'import'], document);
	assert.deepEqual([added.length, there.length, left.map(({ id }: { id: string }) => id)], [9, 0, ['lost']]);
	const { task } = await json(shop, ['planner', 'task', 'show', '--task', 'fix-login']);
	assert.deepEqual([task.goal, task.status, task.branches, task.startedAt, task.updated], ['People get in again', 'open', ['fix/login', 'fix/form'], DAY, LATER]);
	assert.deepEqual(task.live, { steps: [{ text: 'Find it', done: true }, { text: 'Mend it well', done: false }], decisions: 'Keep the form.', questions: 'Which browser?' });
	const { task: old } = await json(shop, ['planner', 'task', 'show', '--task', 'old']);
	assert.deepEqual([old.status, old.closedAt, old.updated, old.close?.[0]?.text ?? JSON.stringify(old)], ['closed', LATER, LATER, 'Merged as #7']);
	assert.equal((await json(folder, ['planner', 'task', 'list'])).tasks[0].id, 'photos');

	const { rules } = await json(shop, ['rules', 'list']);
	const textOf = (wanted: string) => rules.find(({ id }: { id: string }) => id === wanted)?.text;
	assert.match(textOf('plain-dashes'), /The terminal shows them/);
	assert.equal(textOf('run-ci'), 'Run npm ci before the tests\n\nMore on it: `kalfa memory show run-ci`.');
	assert.match((await kalfa(shop, ['memory', 'show', 'run-ci'])).out, /A stale install fails them/);
	const { records } = await json(shop, ['memory', 'list']);
	assert.deepEqual(records.map(({ id, layer, created, body }: Record<string, string>) => [id, layer, created, body!.slice(0, 15)]), [['run-ci', 'github.com/ana/shop', records[0].created, 'A stale install'], ['form-posts-twice', 'github.com/ana/shop', '2026-11-02', 'Both handlers f']]);
	const { notes } = await json(shop, ['planner', 'note', 'list', '--all']);
	assert.deepEqual(notes.map((note: Record<string, unknown>) => [note.title, note.state, (note.made as { at: string }).at.slice(0, 10)]).sort(), [['A dark mode', 'inbox', '2026-11-02'], ['A new tool', 'done', '2026-11-02']]);
	const { learned } = await json(shop, ['memory', 'recent']);
	assert.deepEqual(learned.map(({ changes }: { changes: unknown[] }) => changes.length), [4], 'one write to take back');

	const again = await json(folder, ['setup', 'import'], document);
	assert.deepEqual([again.added.length, again.there.length], [0, 9]);
});

test('a text with a line that reads as a heading or a part of the record comes in as it was', async () => {
	const { json } = machine();
	const shop = repository();
	const text = 'First\n## Close\n## Anything\n**Mood:** good\n**Done:** twice';
	const from = { folder: shop, started: DAY };
	const tasks = [
		{ ...from, id: 'open', goal: 'Go on', status: 'open', notes: text, steps: [{ text: '## Find it', done: false }] },
		{ ...from, id: 'closed', goal: 'Went on', status: 'closed', closed: LATER, result: text },
	];
	assert.equal((await json(shop, ['setup', 'import'], JSON.stringify({ protocol: 1, from: 'reef', tasks }))).added.length, 2);
	const shown = async (id: string) => (await json(shop, ['planner', 'task', 'show', '--task', id])).task;
	const { live } = await shown('open');
	assert.deepEqual([live.notes, live.steps[0].text], [text, '## Find it']);
	assert.deepEqual((await shown('closed')).close, [{ name: 'Done', text }]);
});

test('a document that kalfa cannot read is refused with the field, and writes nothing', async () => {
	const { env, kalfa } = machine();
	const cwd = tempDir();
	const document = { protocol: 1, from: 'reef', tasks: [{ id: 'x', goal: 'No project', status: 'open', started: DAY }] };
	assert.match((await kalfa(cwd, ['setup', 'import'], JSON.stringify(document))).err, /the document to import: tasks\.0: a Task names the folder or the key of its project/);
	assert.match((await kalfa(cwd, ['setup', 'import'], '{')).err, /on stdin is not valid JSON/);
	assert.equal(existsSync(join(env.HOME, '.local/share/kalfa/memory')), false);
});
