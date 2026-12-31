import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { handledEvents, writeEventTable } from '../src/core/fast-path.ts';
import { privateDir } from '../src/core/private-dir.ts';
import { gitRepo, tempDir } from './helpers.ts';
import { machineWith } from './fakes.ts';

test('kalfa refuses to write .kalfa/ when git does not ignore it', () => {
	const root = gitRepo();
	assert.throws(() => privateDir(root), { name: 'KalfaError', message: /git does not ignore it/ });
	assert.equal(existsSync(join(root, '.kalfa')), false);
});

test('kalfa creates .kalfa/ when git ignores it', () => {
	const root = gitRepo({ '.gitignore': '.kalfa/\n' });
	assert.equal(privateDir(root), join(root, '.kalfa'));
	assert.equal(existsSync(join(root, '.kalfa')), true);
});

test('a folder outside git has a private folder of its own', () => {
	const folder = tempDir();
	assert.equal(privateDir(folder), join(folder, '.kalfa'));
});

const a = { name: 'a', handlers: { 'tool.after': () => undefined, 'session.start': () => undefined } };
const b = { name: 'b', handlers: { 'session.start': () => undefined, 'command.before': () => undefined } };

test('the event table lists each handled event once, in Core event order', () => {
	assert.deepEqual(handledEvents([a, b]), ['session.start', 'command.before', 'tool.after']);
	const root = gitRepo({ '.gitignore': '.kalfa/\n' });
	assert.equal(readFileSync(writeEventTable(root, [a, b]), 'utf8'), 'session.start\ncommand.before\ntool.after\n');
});

test('an event a Module handles only on a wake is in no event table', () => {
	const woken = { name: 'woken', handlers: { 'prompt.submit': () => undefined, 'session.start': () => undefined }, wakeOnly: { 'prompt.submit': true as const } };
	assert.deepEqual(handledEvents([woken]), ['session.start']);
	const meter = { name: 'meter', handlers: { 'prompt.submit': () => undefined }, filters: { 'prompt.submit': '/meter' } };
	const root = gitRepo({ '.gitignore': '.kalfa/\n' });
	assert.equal(readFileSync(writeEventTable(root, [woken, meter]), 'utf8'), 'session.start\nprompt.submit\t(/meter)\n', 'the wake-only Module takes no filter away');
	const gated = (gate: () => boolean) => ({ name: 'gated', handlers: { 'prompt.submit': () => undefined }, wakeOnly: { 'prompt.submit': gate } });
	const context = { project: undefined, machine: machineWith() };
	assert.deepEqual(handledEvents([gated(() => true)], context), [], 'wake-only here');
	assert.deepEqual(handledEvents([gated(() => false)], context), ['prompt.submit'], 'a setting makes it run on every prompt');
	const broken = () => {
		throw new Error('bad setting');
	};
	assert.deepEqual(handledEvents([gated(broken)], context), ['prompt.submit'], 'a gate that fails starts Node, so the handler reports it');
});

test('an event keeps its filter only while every Module that handles it has one', () => {
	const push = { name: 'push', handlers: { 'command.before': () => undefined }, filters: { 'command.before': 'git[[:space:]]' } };
	const pr = { name: 'pr', handlers: { 'command.before': () => undefined }, filters: { 'command.before': 'gh[[:space:]]+pr' } };
	const root = gitRepo({ '.gitignore': '.kalfa/\n' });
	assert.equal(readFileSync(writeEventTable(root, [push, pr]), 'utf8'), 'command.before\t(git[[:space:]])|(gh[[:space:]]+pr)\n');
	assert.equal(readFileSync(writeEventTable(root, [push, b]), 'utf8'), 'session.start\ncommand.before\n');
	const guard = { name: 'guard', handlers: { 'command.before': () => undefined, 'tool.after': () => undefined }, filters: { 'command.before': 'x' }, roleFilters: { 'command.before': { main: 'y' }, 'tool.after': { main: '.', worker: 'z' } } };
	assert.equal(readFileSync(writeEventTable(root, [push, guard]), 'utf8'), 'command.before\t(git[[:space:]])|(x)\ncommand.before:main\t(y)\ntool.after:main\t(.)\ntool.after:worker\t(z)\n', 'a line of its own for each role');
	const sized = { name: 'meter', handlers: { 'command.before': () => undefined }, minContext: { 'command.before': 150_000 } };
	const small = { name: 'small', handlers: { 'command.before': () => undefined }, minContext: { 'command.before': 100_000 } };
	assert.equal(readFileSync(writeEventTable(root, [sized, small]), 'utf8'), 'command.before\t\t100000\n', 'the smallest size, no regex');
	assert.equal(readFileSync(writeEventTable(root, [push, sized]), 'utf8'), 'command.before\t(git[[:space:]])\t150000\n');
});
