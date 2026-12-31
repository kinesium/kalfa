// Which code a name means, and the command that means just one code, where
// projects, machines, checkouts and names cross each other.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Refusal } from '../../src/cli/refusal.ts';
import { newestOf, type Offer, pickupCommand } from './offers.ts';
import { chooseOffer } from './pickup-place.ts';

const [APP, OTHER] = ['github.com/o/app', 'github.com/o/other'];
const now = new Date('2026-12-31T12:00:00.000Z');

const offer = (machine: string, project: string, branch: string, { checkout = 'c1', task, from, head = 'a' }: { checkout?: string; task?: string; from?: { machine: string; head: string }; head?: string } = {}): Offer => ({
	machine,
	checkout,
	bundle: { schema: 1, project, branch, head: head.repeat(40), 'head-at': now.toISOString(), commits: 1, base: [], ...(task && { task }), ...(from && { from: { machine: from.machine, head: from.head.repeat(40) } }), made: now.toISOString(), untracked: { names: [], more: 0 }, 'left-out': [] },
});

/** What the command takes, read back from its text as pickup.ts reads it. */
function takes(command: string, offers: readonly Offer[], around?: string): Offer {
	const [name, ...options] = command.replace(/^kalfa sync pickup /, '').split(' ') as [string, ...string[]];
	const option = (key: string) => (options.includes(key) ? options[options.indexOf(key) + 1] : undefined);
	const [project, from] = [option('--project'), option('--from')];
	const left = offers.filter(({ machine, bundle }) => (!from || machine === from) && (!project || bundle.project === project));
	return chooseOffer(left, { name, around, now, none: () => 'none' });
}

const refused = (reason: string, words: RegExp) => (error: unknown) => error instanceof Refusal && error.reason === reason && words.test(error.message);

test('the command means its own code from any folder, and the short one means it in the folder of either project', () => {
	const offers = [
		offer('one', APP, 'main'),
		offer('two', APP, 'main', { head: 'b' }),
		offer('one', OTHER, 'main'),
		offer('one', APP, 'feat/x', { task: 'feat-x' }),
		offer('one', APP, 'feat-x', { checkout: 'c2' }),
		offer('one', OTHER, 'feat-x', { checkout: 'c2' }),
		offer('three', APP, 'by-hand', { head: 'c' }),
		offer('two', APP, 'by-hand', { head: 'd', from: { machine: 'three', head: 'c' } }),
	];
	for (const each of offers) {
		const anywhere = pickupCommand(each, offers, { anywhere: true });
		assert.match(anywhere, new RegExp(`--project ${each.bundle.project}(?: |$)`));
		for (const around of [undefined, APP, OTHER]) assert.equal(takes(anywhere, offers, around), each, `${anywhere} in ${around}`);
		for (const around of [APP, OTHER]) assert.equal(takes(pickupCommand(each, offers), offers, around), each, `${pickupCommand(each, offers)} in ${around}`);
	}
	assert.equal(newestOf(offers).length, offers.length - 1);
});

test('the words stay short where the branch alone is clear, and a name of a branch is safe in a shell', () => {
	const offers = [offer('one', APP, 'feat/x'), offer('two', OTHER, 'feat/y'), offer('one', APP, "a;b$(c)'")];
	assert.deepEqual(offers.map((each) => pickupCommand(each, offers)), ['kalfa sync pickup feat/x', 'kalfa sync pickup feat/y', "kalfa sync pickup a\\;b\\$\\(c\\)\\'"]);
});

test('a branch comes before a Task of that name, the project around the command before others, and a real choice stays with the user', () => {
	const [branch, ofTask] = [offer('one', APP, 'feat-x', { checkout: 'c2' }), offer('one', APP, 'feat/x', { task: 'feat-x' })];
	const choose = (offers: Offer[], name: string, around?: string) => chooseOffer(offers, { name, around, now, none: () => 'none' });
	assert.equal(choose([ofTask, branch], 'feat-x'), branch);
	assert.equal(choose([ofTask], 'feat-x'), ofTask);
	const other = offer('one', OTHER, 'feat-x');
	assert.equal(choose([ofTask, other], 'feat-x', APP), ofTask);
	assert.throws(() => choose([branch, other], 'feat-x'), refused('two-projects', /name one with --project <key>/));
	assert.throws(() => choose([branch, offer('two', APP, 'feat-x', { head: 'b' })], 'feat-x'), refused('code-on-two', /^more than one machine .*--from <machine>$/));
	assert.throws(() => choose([branch, offer('one', APP, 'feat-x', { checkout: 'c3' })], 'feat-x'), refused('code-on-two', /in more than one checkout, each on the branch feat-x; push the work there/));
	assert.throws(() => choose([offer('one', APP, 'a', { task: 't' }), offer('one', APP, 'b', { task: 't' })], 't'), refused('code-on-two', /in more than one checkout: a, b; give the branch/));
	assert.throws(() => choose([branch], 'feat/z'), /^KalfaError: none$/);
});
