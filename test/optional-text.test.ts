// A command whose text is optional ends also when its caller leaves the input
// open and writes nothing, as a program or an agent's shell does. A text that is
// needed is waited for, and one that has begun is read to its end.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { PassThrough } from 'node:stream';
import { test } from 'node:test';
import { setTimeout as wait } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { readThread } from '../modules/agents/threads.ts';
import { type TextNeed, textIn } from '../src/cli/io.ts';
import { main } from '../src/cli/main.ts';
import { memoryHome } from '../src/core/memory/homes.ts';
import { captureIo } from './helpers.ts';
import { fakeHost, inSession, machine, request } from './request-fixtures.ts';

const BIN = fileURLToPath(new URL('../src/cli/bin.ts', import.meta.url));

/** A machine where Agent infra has answered the request `a-database` of Agent work. */
async function answered() {
	const world = machine('[agents, memory, planner, rules]');
	const { base, app, infra } = world;
	const { host } = fakeHost([], { 'github.com/o/infra': infra });
	await request(app, inSession(base, 'w1'), ['new', '--to', 'infra', '--summary', 'A database'], 'Please.', host);
	await request(infra, base, ['take', 'a-database'], '', host);
	await request(infra, base, ['answer', 'a-database'], 'Done: it answers.', host);
	return { ...world, thread: () => readThread([memoryHome(base)], 'a-database') };
}

test('the program ends with an input that stays open, does its work without a text, and says so', { timeout: 60_000 }, async () => {
	const { base, app, thread } = await answered();
	const child = spawn(process.execPath, [BIN, 'agents', 'request', 'done', 'a-database'], { cwd: app, env: { HOME: base.HOME, PATH: process.env.PATH }, stdio: ['pipe', 'pipe', 'pipe'] });
	let said = '';
	child.stderr.on('data', (data) => (said += data));
	child.stdout.resume();
	const [code] = await once(child, 'exit');
	child.stdin.destroy();
	assert.equal(code, 0, said);
	assert.match(said, /^kalfa: no text came on stdin in 5 seconds, so the command goes on without one; <\/dev\/null says at once that there is none$/m);
	assert.deepEqual([thread().status, thread().messages.at(-1)!.text], ['done', undefined]);
});

async function read(input: PassThrough, need: TextNeed, limitMs = 200) {
	const said: string[] = [];
	return { text: await textIn(input, need, { limitMs, say: (line) => said.push(line) }), said: said.length };
}

test('an optional text is waited for until the limit, and read to its end once it has begun', async () => {
	assert.deepEqual(await read(new PassThrough(), 'optional'), { text: '', said: 1 });

	const closed = new PassThrough();
	closed.end();
	assert.deepEqual(await read(closed, 'optional'), { text: '', said: 0 });

	const whole = new PassThrough();
	whole.end('Thanks.\n');
	assert.deepEqual(await read(whole, 'optional'), { text: 'Thanks.\n', said: 0 });

	const slow = new PassThrough();
	slow.write('It ');
	const reads = read(slow, 'optional', 50);
	await wait(150);
	slow.end('works.');
	assert.deepEqual(await reads, { text: 'It works.', said: 0 });
});

test('a needed text is waited for past the limit', async () => {
	const late = new PassThrough();
	const reads = read(late, 'needed', 50);
	await wait(150);
	late.end('The proof.');
	assert.deepEqual(await reads, { text: 'The proof.', said: 0 });
});

test('an input that fails gives its error, and no empty text', async () => {
	const broken = new PassThrough();
	const reads = read(broken, 'optional');
	broken.destroy(new Error('the pipe broke'));
	await assert.rejects(reads, /the pipe broke/);
});

test('each command with an optional text asks for it as one', async () => {
	const world = await answered();
	/** Runs a command whose input stays open: a needed text would never come. */
	const run = async (args: string[], { app, base }: Pick<typeof world, 'app' | 'base'> = world) => {
		const io = captureIo(app, base);
		const reads: TextNeed[] = [];
		const stdin = async (need: TextNeed = 'needed') => {
			reads.push(need);
			if (need === 'needed') throw new Error(`kalfa ${args.join(' ')} waits for ever`);
			return '';
		};
		const code = await main(args, { ...io, stdin });
		assert.deepEqual(reads, ['optional'], `${args.join(' ')}: ${io.stderr.join('\n')}`);
		return { code, err: io.stderr.join('\n') };
	};

	for (const args of [
		['memory', 'add', '--type', 'fact', '--layer', 'personal', '--id', 'tea', '--summary', 'Tea is hot'],
		['memory', 'supersede', 'tea', '--summary', 'Tea is cold'],
		['rules', 'add', '--layer', 'personal', '--id', 'drink', '--summary', 'Drink tea'],
		['rules', 'change', 'drink', '--summary', 'Drink water'],
		['planner', 'note', 'add', '--title', 'Buy tea'],
		['defer', 'add', '--layer', 'personal', '--summary', 'Buy cups'],
		['agents', 'request', 'done', 'a-database'],
	]) {
		const { code, err } = await run(args);
		assert.equal(code, 0, `${args.join(' ')}: ${err}`);
	}

	assert.equal(await main(['planner', 'task', 'start', '--task', 'brew', 'Brew tea'], captureIo(world.app, world.base)), 0);
	assert.equal((await run(['planner', 'task', 'close', '--task', 'brew'])).code, 0);

	const dropped = await run(['agents', 'request', 'drop', 'a-database'], await answered());
	assert.deepEqual([dropped.code, dropped.err.includes('give why it is dropped')], [1, true], 'the reason is needed, and its place is behind the id');

	assert.notEqual((await run(['agents', 'worker', '--note', 'aa01', '--name', 'brew-more', '--json'])).code, 0, 'the session host gives a text only where it has one');
});
