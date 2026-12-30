// What a Task goes on from (ADR 0005): it stands in the first Section of the
// record, and all that a session is told of it comes from there.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { type After, afterLines, afterOf, afterSection, earlierTasks, isAfter, withWorkAt, workAt } from '../src/core/task-after.ts';
import { parseRecord, renderRecord, type TaskRecord } from '../src/core/task-record.ts';

const AT = '2026-01-06T10:00:00.000Z';
const WRITTEN = '2026-01-07T08:00:00.000Z';
const COMMIT = 'a'.repeat(40);

const change: After = { task: 'card-one', end: { is: 'done' }, closedAt: AT, reply: { is: 'go-on', text: 'A switch.\n\n**Done:** no\n## No heading\n> in place of the link', written: WRITTEN } };
const answer: After = { task: 'card-one', end: { is: 'stopped', for: 'secret' }, closedAt: AT, branch: 'feat/one', reply: { is: 'go-on', text: 'Take the free one.', written: WRITTEN } };
const undo: After = { task: 'card-two', end: { is: 'done' }, closedAt: AT, reply: { is: 'undo', written: WRITTEN }, undoes: ['card-two', 'card-one'] };

const record = (id: string, after?: After): TaskRecord => ({ id, path: `/tasks/${id}.md`, header: { schema: 1, goal: 'g', status: 'open', started: '2026-01-07' }, sections: after ? [afterSection(after, WRITTEN, { machine: 'laptop' })] : [] });
const written = (one: TaskRecord): TaskRecord => parseRecord(renderRecord(one), one.path, one.id);

test('the first Section says what the Task goes on from, and gives it back as it was', () => {
	for (const after of [change, answer, undo, { ...undo, end: { is: 'design' }, reply: { ...undo.reply, text: 'It broke the search.' } } as After, { ...answer, undoes: ['card-one'] }]) {
		const one = written(record('next', after));
		assert.deepEqual(afterOf(one), after);
		assert.equal(one.sections[0]!.title, `It goes on from Task ${after.task}`);
		assert.equal(isAfter(one, { is: after.reply.is, task: after.task, written: WRITTEN }), true);
		assert.equal(isAfter(one, { is: after.reply.is, task: after.task, written: AT }), false);
	}
	assert.equal(afterOf(record('anew')), undefined);
});

test('what the Operator refused is in the Remember part, for the Cleanup to keep; an answer and an undo with no words refuse nothing in words', () => {
	const remember = (after: After) => record('next', after).sections[0]!.parts.get('Remember');
	assert.equal(remember({ ...change, reply: { ...change.reply, text: 'A switch\nin place of the link.' } }), '- The Operator refused a part of Task card-one (kalfa planner task show --task card-one) and says: "A switch in place of the link."');
	assert.match(remember({ ...undo, reply: { ...undo.reply, text: 'It broke the search.' } })!, /^- The Operator refused the work of Task card-two \(.*\) and says: "It broke the search\."$/);
	assert.deepEqual([remember(answer), remember(undo)], [undefined, undefined]);
});

test('the lines of the first prompt', () => {
	const plain = { ...change, reply: { ...change.reply, text: 'A switch in place of the link.' } };
	assert.deepEqual(afterLines(plain, true), [
		`This card goes on from Task card-one, which was done on ${AT}: read its close first (kalfa planner task show --task card-one). The Operator refused a part of it and wants: "A switch in place of the link.". Where their words and the goal differ, their words hold. What it merged stays until yours is merged, and See and Undo of your close cover all that the card merged.`,
	]);
	assert.deepEqual(afterLines(answer, true), [
		`This card goes on from Task card-one, which stopped (secret) on ${AT}: read its close first (kalfa planner task show --task card-one). The Operator answers: "Take the free one.". Where their words and the goal differ, their words hold. Its work is on this branch already, from feat/one. When your pull request replaces an open one of it, close that one.`,
	]);
	assert.match(afterLines(answer, false)[0]!, /Its work is on the branch feat\/one\./);
	const back = 'The Operator wants the work of this card undone: Tasks card-two, card-one. Read the close of each (kalfa planner task show --task card-two; kalfa planner task show --task card-one). Take back what they merged by a pull request, close their open ones, and build nothing in its place.';
	assert.deepEqual(afterLines(undo, true), [back]);
	assert.deepEqual(afterLines({ ...undo, reply: { ...undo.reply, text: 'It broke the search.' } }, true), [`${back} They say: "It broke the search.".`]);
	assert.equal(afterLines({ ...answer, undoes: ['card-two', 'card-one'] }, true)[1], back, 'an answer to an undo that stopped goes on with the undo');
	assert.deepEqual(afterLines(undefined, true), []);
	const [long] = afterLines({ ...change, reply: { ...change.reply, text: `${'word\n'.repeat(400)}` } }, true);
	assert.ok(!long!.includes('\n') && long!.length < 1200, 'one line, with the words cut');
});

test('the earlier Tasks of a card, the newest first; one that cannot be found ends them, and a circle does too', () => {
	const records: Record<string, TaskRecord> = { three: record('three', { ...change, task: 'two' }), two: record('two', { ...change, task: 'one' }), one: record('one'), lost: record('lost', { ...change, task: 'away' }) };
	const read = (id: string) => records[id];
	assert.deepEqual(earlierTasks(records['three']!, read).map(({ id, record: found }) => [id, !!found]), [['two', true], ['one', true]]);
	assert.deepEqual(earlierTasks(records['lost']!, read), [{ id: 'away', record: undefined }]);
	assert.deepEqual(earlierTasks(records['one']!, read), []);
	records['one'] = record('one', { ...change, task: 'three' });
	assert.deepEqual(earlierTasks(records['three']!, read).map(({ id }) => id), ['two', 'one']);
});

test('the close says the commit and the machine of the work', () => {
	const close = new Map([['Done', 'x']]);
	const at = (one: { commit: string; machine?: string }) => workAt(written({ ...record('x'), header: { ...record('x').header, status: 'closed', closed: '2026-01-07' }, close: withWorkAt(close, one) }));
	assert.deepEqual(at({ commit: COMMIT, machine: 'laptop' }), { commit: COMMIT, machine: 'laptop' });
	assert.deepEqual(at({ commit: COMMIT }), { commit: COMMIT });
	assert.equal(workAt({ close }), undefined);
});
