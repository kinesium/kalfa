// Fixtures for the team Module's tests: a team of three on a stand-in for
// GitHub, and a machine of one of them with a checkout of a project, on which
// sessions start in a fake host.
import { chmodSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { GitHubStandIn } from '../../test/github-stand-in.ts';
import { captureIo, tempDir } from '../../test/helpers.ts';
import { fakeHost, inSession } from '../../test/request-fixtures.ts';
import { cloned, servedAs } from '../../test/space-fixtures.ts';
import { adapters } from '../../src/adapters/index.ts';
import type { AgentHost, HostAgentSession } from '../../src/core/agent-host.ts';
import { KalfaError } from '../../src/core/errors.ts';
import { rememberFolder } from '../../src/core/known-folders.ts';
import { errandCommands } from './command.ts';
import { gitHub } from './github.ts';
import type { Terms } from './settings.ts';
import { look, nothingSeen, type Seen, type WatchDeps } from './watch.ts';

export const REPOSITORY = 'pier/team';
export const PEOPLE = { 'token-ana': 'ana', 'token-ben': 'ben', 'token-eve': 'eve' };

/** A PATH with a gh whose login is `person`, before the programs of this machine. */
export function pathWithGh(person: string): string {
	const dir = tempDir();
	writeFileSync(join(dir, 'gh'), `#!/bin/sh\n[ "$1 $2" = "auth token" ] && echo token-${person}\n`);
	chmodSync(join(dir, 'gh'), 0o755);
	return `${dir}:${process.env.PATH}`;
}

/** The machine settings and the environment of `person`, whose machine is in the team. */
export function machineOf(person: string, api: string, { name = `${person}s-mac`, more = '' } = {}): NodeJS.ProcessEnv {
	const home = tempDir();
	mkdirSync(join(home, '.config', 'kalfa'), { recursive: true });
	writeFileSync(join(home, '.config', 'kalfa', 'config.yaml'), `schema: 2\nmachine: ${name}\nmodules: [planner, team]\nsettings:\n  team:\n    repository: ${REPOSITORY}\n    folder: ${home}\n${more}`);
	return { HOME: home, PATH: pathWithGh(person), KALFA_GITHUB_API: api };
}

export const TERMS: Terms = { to: ['ben'], projects: ['github.com/pier/*'], 'at-most': 2, 'own-login': false, walls: false };

/** A checkout of github.com/pier/<name> that the machine knows. */
export function checkout(env: NodeJS.ProcessEnv, name = 'app') {
	const repo = cloned({}, name);
	servedAs(repo, `pier/${name}`);
	rememberFolder(env, repo.main);
	return repo;
}

/** Ana's machine, open to Ben for the projects of the pier, with a checkout of `app`. */
export async function anasMachine(terms: Partial<Terms> = {}, name?: string) {
	const github = new GitHubStandIn(PEOPLE, REPOSITORY);
	const api = await github.start();
	const env = machineOf('ana', api, { name });
	const repo = checkout(env);
	const { host: fake, calls, sessions } = fakeHost();
	// What a host says is how it was then, and does not change with it.
	const host: AgentHost = { ...fake, sessions: () => structuredClone(sessions) };
	const logged: string[] = [];
	const seen = nothingSeen();
	const clock = { at: Date.now() };
	const deps: WatchDeps = { github: gitHub(env.HOME!, env), repository: REPOSITORY, machine: name ?? 'anas-mac', open: { ...TERMS, ...terms }, host, adapters, env, now: () => new Date(clock.at), log: (line) => logged.push(line) };
	return { github, api, env, repo, host, calls, sessions, logged, deps, seen, clock, look: (with_: Partial<WatchDeps> = {}, from: Seen = seen) => look({ ...deps, ...with_ }, from) };
}

/** Runs `kalfa team <args>`. */
export async function team(env: NodeJS.ProcessEnv, args: string[], stdin = '', cwd = env.HOME!) {
	const io = captureIo(cwd, env, stdin);
	const [word, ...rest] = args;
	const command = errandCommands(gitHub, 10).find(({ name }) => name === word)!;
	try {
		const code = await command.run(rest, io);
		return { code, out: io.stdout.join('\n'), err: io.stderr.join('\n'), error: undefined as string | undefined };
	} catch (error) {
		if (error instanceof KalfaError) return { code: 1, out: io.stdout.join('\n'), err: io.stderr.join('\n'), error: error.message };
		throw error;
	}
}

/** The environment of the session with the id `id` on this machine. */
export const sessionOf = (env: NodeJS.ProcessEnv, id: string): NodeJS.ProcessEnv => inSession(env, id);

/** What the agent of a session does now. */
export const does = (sessions: HostAgentSession[], id: string, doing: HostAgentSession['doing']): void => void Object.assign(sessions.find((each) => each.id === id)!, { doing });
