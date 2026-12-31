// How a machine joins a team, opens and closes (ADR 0010): what its owner has to
// say first, what stays, the service, and that no agent does it.
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { kalfaModules, raise } from '../../test/fakes.ts';
import { GitHubStandIn } from '../../test/github-stand-in.ts';
import { captureIo, tempDir } from '../../test/helpers.ts';
import { handlerContext } from '../../test/request-fixtures.ts';
import { KalfaError } from '../../src/core/errors.ts';
import { loadSettings } from '../../src/core/settings.ts';
import { unmarked } from './errand.ts';
import { anasMachine, checkout, PEOPLE, pathWithGh, REPOSITORY, sessionOf, team } from './fixtures.ts';
import { gitHub } from './github.ts';
import { showMachine } from './machines.ts';
import { openCommands, type OpenDeps } from './open-commands.ts';
import { launchAgent, systemdUnit } from './service.ts';
import { openTerms, teamSettings } from './settings.ts';

/** Ana's machine before it is in any team, and the commands of its owner. */
async function newMachine() {
	const github = new GitHubStandIn(PEOPLE);
	github.repositories.set('pier/open', false).set(REPOSITORY, true);
	const home = tempDir();
	mkdirSync(join(home, '.config', 'kalfa'), { recursive: true });
	mkdirSync(join(home, 'Documents'));
	writeFileSync(join(home, '.config', 'kalfa', 'config.yaml'), 'schema: 2\nmachine: anas-mac\nmodules: [planner]\n# mine\n');
	const env: NodeJS.ProcessEnv = { HOME: home, PATH: pathWithGh('ana'), KALFA_GITHUB_API: await github.start(), KALFA_HOST: '/apps/casterm' };
	const service: string[] = [];
	const deps: OpenDeps = { registry: kalfaModules, gitHubOf: gitHub, service: { start: () => void service.push('start'), end: () => void service.push('end') }, whyNoWalls: () => undefined };
	const run = async (...args: string[]) => {
		const io = captureIo(home, env);
		const [word, ...rest] = args;
		try {
			await openCommands(deps).find(({ name }) => name === word)!.run(rest, io);
			return { out: io.stdout.join('\n'), error: '' };
		} catch (error) {
			if (error instanceof KalfaError) return { out: io.stdout.join('\n'), error: error.message };
			throw error;
		}
	};
	return { github, env, home, service, run };
}

const OPEN = ['open', '--to', 'ben', '--for', 'github.com/pier/*'];

test('a team has a private repository, and joining it opens nothing', async () => {
	const { github, env, run } = await newMachine();
	assert.match((await run('join', 'pier/open')).error, /pier\/open is public, so everybody could read the errands/);
	assert.match((await run('join', 'pier/new')).error, /sees no repository pier\/new .*--make makes it, private/);
	assert.match((await run('open')).error, /this machine is in no team/);
	assert.match((await run('join', 'pier/new', '--make')).out, /Made pier\/new on GitHub, private\.[^]*It takes no errands yet/);
	assert.equal(github.repositories.get('pier/new'), true);
	assert.deepEqual(github.labels, ['waiting', 'working', 'asks', 'answered', 'machine']);
	assert.deepEqual([loadSettings(env).modules, openTerms(teamSettings(env)!)], [['planner', 'team'], undefined]);
	assert.match(readFileSync(join(env.HOME!, '.config', 'kalfa', 'config.yaml'), 'utf8'), /# mine/);
	github.stop();
});

test('its owner says once for whom, for what and on which login it works, and one word opens it again', async () => {
	const { github, env, home, service, run } = await newMachine();
	await run('join', REPOSITORY);
	assert.match((await run(...OPEN, '--harness', 'castro', '--login', 'own')).error, /no checkout on this machine is of github\.com\/pier\/\*/);
	checkout(env);
	checkout({ ...env, HOME: home }, 'maps');
	const { error } = await run(...OPEN, '--harness', 'castro');
	assert.match(error, /"You also may not make your Account available to anyone else"/);
	assert.deepEqual([service, teamSettings(env)?.open], [[], false], 'nothing opens without it');
	assert.match((await run(...OPEN, '--harness', 'castro', '--login', 'CASTRO_ACCOUNTS=team', '--dry-run')).out, /^anas-mac would be open/);
	assert.deepEqual(service, []);

	const { out } = await run(...OPEN, '--harness', 'castro', '--login', 'CASTRO_ACCOUNTS=team', '--env', 'API_KEY=abc', '--shut', 'letters');
	for (const line of [/^people +ben$/m, /^projects +github\.com\/pier\/\*\n +here: app, maps$/m, /^runs +castro\n +on CASTRO_ACCOUNTS=team, API_KEY=…$/m, /^shut +~\/Documents, ~\/letters$/m]) assert.match(out, line);
	const terms = openTerms(teamSettings(env)!)!;
	assert.deepEqual(terms, { to: ['ben'], projects: ['github.com/pier/*'], 'at-most': 2, harness: 'castro', env: { CASTRO_ACCOUNTS: 'team', API_KEY: 'abc' }, 'own-login': false, shut: [join(home, 'Documents'), join(home, 'letters')], walls: true });
	assert.equal(teamSettings(env)!.host, '/apps/casterm');

	await run('close');
	assert.equal(openTerms(teamSettings(env)!), undefined);
	await run('open');
	assert.deepEqual(openTerms(teamSettings(env)!), terms);
	assert.deepEqual(service, ['start', 'end', 'start']);
	assert.match((await run('leave')).out, /has left the team of pier\/team/);
	assert.deepEqual([loadSettings(env).modules, loadSettings(env).settings], [['planner'], {}]);
	github.stop();
});

test('booster opens only for people who may see everything, since it takes no walls of kalfa', async () => {
	const { github, env, run } = await newMachine();
	await run('join', REPOSITORY);
	checkout(env);
	env.KALFA_HOST = '/apps/booster';
	assert.match((await run(...OPEN, '--login', 'own')).error, /--no-walls --login own, and only for people who may see all that you do/);
	assert.match((await run(...OPEN, '--login', 'own', '--no-walls')).out, /^shut +nothing: they reach all that you do$/m);
	github.stop();
});

test('its sign says whom it is open to and what is at work, and is written again only as that changes', async () => {
	const { github, deps, env } = await anasMachine();
	const at = new Date();
	const shown = await showMachine(deps.github, REPOSITORY, 'anas-mac', deps.open!, 0, at);
	const again = await showMachine(deps.github, REPOSITORY, 'anas-mac', deps.open!, 0, at, shown);
	assert.equal(github.counted.filter((each) => each.startsWith('POST')).length, 1);
	await showMachine(deps.github, REPOSITORY, 'anas-mac', deps.open!, 1, at, again);
	assert.deepEqual([github.issues.length, github.issue(1).title, unmarked(github.issue(1).body).text.split('\n').slice(0, 2)], [1, 'anas-mac', ['Open to ana, ben, for `github.com/pier/*`.', '1 of 2 errands at work.']]);
	assert.match((await team(env, ['list'])).out, /open +anas-mac +of ana +1 of 2 at work +github\.com\/pier\/\*/);
	github.stop();
});

test('an agent opens no machine, and hears at each start of its context what it works on', async () => {
	const ana = await anasMachine();
	const context = (env: NodeJS.ProcessEnv) => handlerContext(ana.repo.main, env);
	const base = { harness: 'castro', cwd: ana.repo.main };
	const refused = async (command: string) => (await raise('team', { ...base, name: 'command.before', command }, context(ana.env)))?.block;
	for (const command of ['kalfa team open --to eve', 'cd x && kalfa  team "join" a/b', 'node kalfa.mjs team close', 'kalfa team leave']) assert.match((await refused(command)) ?? '', /is the user's alone/, command);
	for (const command of ['kalfa team open --to eve --dry-run', 'kalfa team list', 'kalfa team ask ben "open the gates"', 'kalfa team --help']) assert.equal(await refused(command), undefined, command);

	ana.github.write('ben', 'app: one', { to: ['ana'] });
	await ana.look();
	const agent = sessionOf(ana.env, ana.sessions[0]!.id);
	const start = { ...base, name: 'session.start', source: 'compact' } as const;
	assert.match((await raise('team', start, context(agent)))?.context ?? '', /^This session works on errand 1 of ben, "app: one"/);
	assert.equal(await raise('team', start, context(sessionOf(ana.env, 'another'))), undefined);
	const close = { ...base, name: 'task.close', task: 'errand-1-one', record: '' } as const;
	assert.match((await raise('team', close, context(agent)))?.context ?? '', /ben has no answer to errand 1 yet/);
	await team(agent, ['answer', '1', 'Done']);
	assert.equal(await raise('team', close, context(agent)), undefined);
	ana.github.stop();
});

test('the service keeps the watcher running, with the PATH of the one who opened the machine', () => {
	const env = { HOME: '/home/ana', PATH: '/usr/bin:/opt/a & b', SECRET: 'x' };
	const plist = launchAgent('/home/ana/.local/bin/kalfa', env);
	for (const part of ['<array><string>/home/ana/.local/bin/kalfa</string><string>team</string><string>watch</string></array>', '<key>PATH</key><string>/usr/bin:/opt/a &amp; b</string>', '<key>KeepAlive</key>\n\t<true/>']) assert.ok(plist.includes(part), part);
	const unit = systemdUnit('/home/ana/.local/bin/kalfa', env);
	for (const part of ['ExecStart="/home/ana/.local/bin/kalfa" team watch', 'Environment="PATH=/usr/bin:/opt/a & b"', 'Restart=always']) assert.ok(unit.includes(part), part);
	assert.ok(!`${plist}${unit}`.includes('SECRET'));
	assert.ok(!existsSync('/home/ana/.local'));
});
