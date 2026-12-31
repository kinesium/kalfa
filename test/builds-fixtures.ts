// A small program in the place of kalfa, in a repository in the place of
// GitHub's: it builds in a moment, and each commit says what is broken in it.
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { adapters } from '../src/adapters/index.ts';
import { childOf, type Command } from '../src/cli/command.ts';
import { updateCommands } from '../src/cli/commands/update.ts';
import type { BuildsJson } from '../src/cli/json.ts';
import { currentLink, liveBuild } from '../src/core/builds/folder.ts';
import { captureIo, tempDir } from './helpers.ts';

export type Fault = 'none' | 'build' | 'smoke' | 'hangs' | 'reads-nothing' | 'writes' | 'hook' | 'install' | 'update' | 'kills';

const PROGRAM = `#!/bin/sh
fault=@FAULT@
memory=$HOME/.local/share/kalfa/memory
echo "@NAME@ $*" >> "$HOME/calls"
case "$fault $*" in
'smoke setup doctor --smoke') echo 'ok    one step'; echo 'FAIL  hooks fire: no answer'; exit 1 ;;
'hangs setup doctor --smoke') sleep 60 ;;
*' setup doctor --smoke') command -v jq > /dev/null || { echo 'FAIL  memory: the second prompt started Node'; exit 1; } ;;
'install setup install') echo 'kalfa setup install: the settings are gone' >&2; exit 1 ;;
*' setup install') [ ! -e "$HOME/no-install" ] || exit 1 ;;
'update setup update state --json') exit 1 ;;
'kills task list --json') kill -9 $PPID; exit 1 ;;
'writes task list --json') echo more >> "$memory/personal/fact.md" ;;
'hook claude '*) exit 1 ;;
esac
items='[{}]'
[ "$fault" = reads-nothing ] && items='[]'
[ -d "$memory" ] || items='[]'
if [ "$*" = 'setup doctor --json' ] && [ -e "$HOME/kill-in-switch" ]; then
	rm "$HOME/kill-in-switch"
	kill -9 $PPID
	exit 1
fi
case "$*" in
'setup doctor --json') echo '{"schema":2,"harnesses":[{"name":"claude","changes":["skills: link @NAME@"]}]}' ;;
*--json) printf '{"schema":2,"tasks":%s,"plans":%s,"items":%s,"agents":%s,"requests":%s,"modules":[{}]}\\n' "$items" "$items" "$items" "$items" "$items" ;;
esac
`;

const BUILD = `import { chmodSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
const fault = readFileSync('fault', 'utf8').trim();
if (fault === 'build') throw new Error('a name that is nowhere');
mkdirSync('dist', { recursive: true });
for (const file of ['kalfa', 'kalfa-hook']) {
	writeFileSync('dist/' + file, readFileSync('program.sh', 'utf8'));
	chmodSync('dist/' + file, 0o755);
}
`;
const PACK = `import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
mkdirSync(process.argv[2], { recursive: true });
execFileSync('tar', ['-czf', process.argv[2] + '/kalfa.tar.gz', 'dist', 'package.json']);
`;

const IDENTITY = { GIT_CONFIG_GLOBAL: '/dev/null', GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' };

export interface World {
	home: string;
	env: NodeJS.ProcessEnv;
	origin: string;
	/** Commits a kalfa with this fault, or a change of these files, on `branch`; returns the commit. */
	commit(what: Fault | Record<string, string>, branch?: string): string;
	git(...args: string[]): string;
	/** Runs `kalfa setup update <args> --json` as the live build does. */
	update(...args: string[]): Promise<BuildsJson>;
	/** The same for a person: the exit code and what it says. */
	say(...args: string[]): Promise<{ code: number; out: string; err: string }>;
	/** Runs it in a process of its own, which a build of the fault `kills` kills in its trial, and any build in the switch to it when `at` says so. */
	killed(at: 'trial' | 'switch', ...args: string[]): void;
	/** The commands that builds were asked in this home, and not in a trial. */
	calls(): string[];
	live(): string | undefined;
}

export const runUpdate = async (args: readonly string[], env: NodeJS.ProcessEnv, root: string) => {
	const group = updateCommands(adapters, () => root);
	const named = args[0] === undefined ? undefined : childOf(group, args[0]);
	const io = captureIo(env.HOME!, env);
	const code = await ((named ?? group.own) as Command).run([...(named ? args.slice(1) : args)], io);
	return { code, out: io.stdout.join('\n'), err: io.stderr.join('\n') };
};

/** A machine with the release 1.0.0 of the small program, which follows `follows`. */
export function buildsWorld({ follows = 'dev', installed = true } = {}): World {
	const [home, origin] = [tempDir(), tempDir()];
	const env: NodeJS.ProcessEnv = { HOME: home, PATH: process.env.PATH, TMPDIR: tempDir(), KALFA_REPOSITORY: origin };
	const git = (...args: string[]) => execFileSync('git', ['-C', origin, ...args], { env: { ...process.env, ...IDENTITY }, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
	const write = (files: Record<string, string>) => {
		for (const [path, text] of Object.entries(files)) {
			mkdirSync(join(origin, path, '..'), { recursive: true });
			writeFileSync(join(origin, path), text);
		}
	};
	let count = 0;
	const commit: World['commit'] = (what, branch = 'develop') => {
		if (count++) git('switch', '-q', ...(git('branch', '--list', branch) ? [branch] : ['-c', branch]));
		write(typeof what === 'string' ? { fault: `${what}\n`, 'program.sh': PROGRAM.replace('@FAULT@', what).replaceAll('@NAME@', `${what}-${count}`) } : what);
		git('add', '.');
		git('commit', '-q', '-m', `commit ${count}`);
		return git('rev-parse', 'HEAD');
	};
	const manifest = { name: 'kalfa', version: '1.0.0', private: true };
	git('init', '-q', '-b', 'develop');
	write({
		'package.json': JSON.stringify({ ...manifest, type: 'module', scripts: { build: 'node build.mjs', pack: 'node pack.mjs' } }),
		'package-lock.json': JSON.stringify({ ...manifest, lockfileVersion: 3, packages: { '': manifest } }),
		'build.mjs': BUILD,
		'pack.mjs': PACK,
	});
	commit('none');
	return world();

	function world(): World {
		mkdirSync(join(home, '.local/share/kalfa/memory/personal'), { recursive: true });
		writeFileSync(join(home, '.local/share/kalfa/memory/personal/fact.md'), 'a fact\n');
		mkdirSync(join(home, '.config/kalfa'), { recursive: true });
		writeFileSync(join(home, '.config/kalfa/config.yaml'), 'schema: 2\nmodules: [memory, sync]\n');
		if (follows !== 'release') writeFileSync(join(home, '.config/kalfa/builds.yaml'), `schema: 1\nfollows: ${follows}\n`);
		if (installed) install();
		const root = () => (existsSync(currentLink(env)) ? liveBuild(env)!.dir : resolve('.'));
		return {
			home,
			env,
			origin,
			commit,
			git,
			update: async (...args) => JSON.parse((await runUpdate([...args, '--json'], env, root())).out) as BuildsJson,
			say: (...args) => runUpdate(args, env, root()),
			killed: (at, ...args) => {
				if (at === 'switch') writeFileSync(join(home, 'kill-in-switch'), '');
				const run = `import { runUpdate } from ${JSON.stringify(import.meta.url)}; await runUpdate(${JSON.stringify(args)}, process.env, ${JSON.stringify(root())});`;
				const { signal, stderr } = spawnSync(process.execPath, ['--input-type=module', '-e', run], { env, encoding: 'utf8' });
				assert.equal(signal, 'SIGKILL', stderr);
			},
			calls: () => (existsSync(join(home, 'calls')) ? readFileSync(join(home, 'calls'), 'utf8').trim().split('\n') : []),
			live: () => liveBuild(env)?.commit,
		};
	}

	function install(): void {
		const stage = tempDir();
		execFileSync('sh', ['-c', `git -C '${origin}' archive HEAD | tar -x -C '${stage}' && cd '${stage}' && node build.mjs && node pack.mjs out`], { env: { ...process.env, ...IDENTITY } });
		writeFileSync(join(home, '.config/kalfa/install.yaml'), 'schema: 2\nharnesses: {}\nsteps: [x]\n');
		execFileSync('sh', ['install.sh'], { env: { ...env, KALFA_PACKAGE: join(stage, 'out/kalfa.tar.gz') }, stdio: 'pipe' });
	}
}
