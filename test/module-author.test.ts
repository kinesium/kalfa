// A Module that somebody writes, from `kalfa setup modules new` to a session
// that runs it, and one from a git repository (ADR 0008). Every Module that
// kalfa ships passes the check that such a Module gets.
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { test } from 'node:test';
import { main } from '../src/cli/main.ts';
import { moduleProblems } from '../src/core/module-check.ts';
import { loadModuleSource, moduleFolders } from '../src/core/module-source.ts';
import { modulesRoot } from '../src/core/package-root.ts';
import { loadSettings, settingsPath } from '../src/core/settings.ts';
import { refusedToAgent } from '../src/modules/operators-commands.ts';
import { captureIo, gitRepo, tempDir, tempRepo } from './helpers.ts';

function machine() {
	const env = { HOME: tempDir(), PATH: process.env.PATH };
	const kalfa = async (cwd: string, args: string[], stdin = '') => {
		const io = captureIo(cwd, env, stdin);
		const code = await main(args, io);
		return { code, out: io.stdout.join('\n'), err: io.stderr.join('\n') };
	};
	const ok = async (cwd: string, ...args: string[]) => {
		const { code, out, err } = await kalfa(cwd, args);
		assert.equal(code, 0, `${args.join(' ')}: ${out}${err}`);
		return out;
	};
	return { env, kalfa, ok };
}

test('every Module that kalfa ships passes the check', async () => {
	const dirs = [modulesRoot({})];
	const names = moduleFolders(dirs);
	for (const name of names) assert.deepEqual(await moduleProblems(loadModuleSource(dirs, name), new Set(names)), [], name);
});

test('a new Module works as it is written: checked, added, turned on, run by a session and by hand, and removed', async () => {
	const { env, kalfa, ok } = machine();
	const at = tempDir();
	await ok(at, 'setup', 'modules', 'new', 'deploy-watch');
	assert.equal((await kalfa(at, ['setup', 'modules', 'new', 'deploy-watch'])).code, 1, 'it writes over nothing');
	assert.match(await ok(at, 'setup', 'modules', 'check', 'deploy-watch', '--run'), /^ok +deploy-watch [^]*session\.start +\{"context":"The Module deploy-watch is on\."\}/m);

	await ok(at, 'setup', 'modules', 'add', 'deploy-watch', '--dry-run');
	assert.equal(existsSync(settingsPath(env)), false);
	assert.match(await ok(at, 'setup', 'modules', 'add', 'deploy-watch'), /runs at +session\.start\n +allows +kalfa deploy-watch hello\*/);
	assert.match((await kalfa(at, ['deploy-watch', 'hello'])).err, /the Module deploy-watch is off here/, 'added is not turned on');
	await ok(at, 'setup', 'enable', 'deploy-watch');
	assert.equal(await ok(at, 'deploy-watch', 'hello'), 'It works.');
	const repo = gitRepo();
	const start = await kalfa(repo, ['setup', 'hook', 'claude', 'session.start'], JSON.stringify({ session_id: 's', hook_event_name: 'SessionStart', source: 'startup', cwd: repo }));
	assert.match(start.out, /The Module deploy-watch is on\./);

	assert.match(await ok(at, 'setup', 'modules', 'remove', 'deploy-watch'), /deploy-watch is off now/);
	assert.deepEqual([loadSettings(env)['module-dirs'], loadSettings(env).modules?.includes('deploy-watch'), existsSync(join(at, 'deploy-watch'))], [undefined, false, true]);
});

test('the check names what module.yaml and module.ts do not say alike', async () => {
	const { kalfa } = machine();
	const dir = tempRepo({
		'odd/module.yaml': "schema: 2\nsummary: Odd\nrequires: [nobody]\nevents:\n  prompt.submit: { matches: '(' }\n  turn.end:\nsettings:\n  size: { description: d, type: number, default: big }\n",
		'odd/module.mjs': "export default { on: { 'turn.end': 3, 'task.close': () => undefined }, commands: [{ name: 'Go', summary: 's' }] };\n",
		'odd/skills/walk/SKILL.md': '---\nname: run\n---\n',
		'broken/module.yaml': 'schema: 2\nsummary: Broken\n',
		'broken/module.mjs': 'export const nothing = 1;\n',
	});
	const { code, out } = await kalfa(dir, ['setup', 'modules', 'check', 'odd', 'broken', '--json']);
	assert.equal(code, 1);
	const problems = Object.fromEntries(JSON.parse(out).modules.map((module: { name: string; problems: string[] }) => [module.name, module.problems.join('\n')]));
	for (const says of [/names the Module nobody/, /its settings cannot be read where nobody wrote any/, /no handler for it/, /task\.close, and module\.yaml does not name it/, /turn\.end is no function/, /no regular expression that bash reads: \(/, /called 'Go'/, /Go has no audience/, /Go has no run/, /its header calls it run/, /has no description/]) assert.match(problems.odd, says);
	assert.match(problems.broken, /has no Module as its default export/);
	await kalfa(dir, ['setup', 'modules', 'add', dir]);
	assert.equal((await kalfa(dir, ['--help'])).code, 0, 'the others go on');
	assert.match((await kalfa(dir, ['broken', 'x'])).err, /^kalfa broken: the Module broken is left out: .*default export\nWhat is wrong with it: kalfa setup modules check broken$/);
});

test('a repository is pinned to a commit, moves only when it is added again, and what was fetched goes with it', async () => {
	const { env, kalfa, ok } = machine();
	const repo = gitRepo({ 'modules/tide/module.yaml': 'schema: 2\nsummary: The tide\n', 'modules/tide/module.mjs': "export default { commands: [{ name: 'now', audience: 'person', summary: 'Say it', usage: '', run: async (args, io) => (io.out('low'), 0) }] };\n" });
	const commit = (message: string) => {
		execFileSync('git', ['-C', repo, 'add', '-A']);
		execFileSync('git', ['-C', repo, '-c', 'user.name=t', '-c', 'user.email=t@localhost', '-c', 'commit.gpgsign=false', 'commit', '-q', '-m', message]);
		return execFileSync('git', ['-C', repo, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
	};
	const first = commit('low');
	const url = `file://${repo}`;
	const cwd = tempDir();
	await ok(cwd, 'setup', 'modules', 'add', url);
	assert.deepEqual(loadSettings(env)['module-dirs'], [{ git: url, commit: first, path: 'modules' }]);
	await ok(cwd, 'setup', 'enable', 'tide');
	assert.equal(await ok(cwd, 'tide', 'now'), 'low');

	writeFileSync(join(repo, 'modules/tide/module.mjs'), readFileSync(join(repo, 'modules/tide/module.mjs'), 'utf8').replace('low', 'high'));
	const second = commit('high');
	assert.equal(await ok(cwd, 'tide', 'now'), 'low', 'nothing changes before the user says so');
	assert.match(await ok(cwd, 'setup', 'modules', 'add', url), new RegExp(`at ${second.slice(0, 12)} · it was at ${first.slice(0, 12)}`));
	const root = join(env.HOME, '.local/share/kalfa/sources');
	const checkouts = execFileSync('find', [root, '-name', 'module.yaml'], { encoding: 'utf8' }).trim().split('\n');
	assert.deepEqual([checkouts.length, checkouts[0]!.includes(second)], [1, true], 'the older checkout is gone');

	await ok(cwd, 'setup', 'modules', 'remove', url);
	assert.equal(execFileSync('find', [root, '-name', 'module.yaml'], { encoding: 'utf8' }), '');
	assert.match((await kalfa(cwd, ['setup', 'modules', 'add', 'file:///nowhere/x.git'])).err, /git ls-remote/);
});

test('a name that is there already, a folder with no Module and a folder that is none are refused', async () => {
	const { kalfa } = machine();
	const dir = tempRepo({ 'planner/module.yaml': 'schema: 2\nsummary: Mine\n', 'empty/notes.md': 'x\n' });
	mkdirSync(join(dir, 'nothing'));
	for (const [given, why] of [['planner', /has a Module planner already/], ['empty', /holds no Module/], ['gone', /is no folder here and no git address/]] as const) {
		const { code, err } = await kalfa(dir, ['setup', 'modules', 'add', given]);
		assert.equal(code, 1);
		assert.match(err, why);
	}
});

test("an agent's shell is refused to add and to remove Modules, and free to write and to check one", () => {
	for (const command of ['kalfa setup modules add .', 'kalfa setup modules remove x']) assert.match(refusedToAgent(command) ?? '', /the user's alone/, command);
	for (const command of ['kalfa setup modules new x', 'kalfa setup modules check .', 'kalfa setup modules add . --dry-run', 'git submodule add x']) assert.equal(refusedToAgent(command), undefined, command);
});
