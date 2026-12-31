// `kalfa team watch` (ADR 0009): the service that looks at the errands every
// twenty seconds for as long as the machine is open, and after that until those
// it holds have ended. GitHub does not count a look that finds nothing new.
import { type ChildProcess, spawn } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import type { Adapter } from '../../src/adapters/adapter.ts';
import { type Command, parseCommandArgs } from '../../src/cli/command.ts';
import { printText } from '../../src/cli/output.ts';
import { contractHost, hostExec } from '../../src/contract/host.ts';
import { type AgentHost, boosterAgentHost } from '../../src/core/agent-host.ts';
import { KalfaError } from '../../src/core/errors.ts';
import { hostNameOf } from '../../src/core/host-session.ts';
import { machineName } from '../../src/core/machine-name.ts';
import { machineDataDir } from '../../src/core/machine-paths.ts';
import { onPath } from '../../src/core/path-lookup.ts';
import { type GitHubOf, Unreachable } from './github.ts';
import { type Shown, showMachine } from './machines.ts';
import { openTerms, requireTeam } from './settings.ts';
import { atWork, look, nothingSeen } from './watch.ts';

const EVERY_MS = 20_000;

/** Gives the watcher of a machine its session host. */
export type WatcherHostOf = (program: string | undefined, env: NodeJS.ProcessEnv) => AgentHost | undefined;

const hostOf: WatcherHostOf = (program, env) => {
	if (!program) return undefined;
	return basename(program) === 'booster' ? boosterAgentHost() : contractHost(hostNameOf(program), hostExec(program), env);
};

function isAlive(pid: number): boolean {
	try {
		process.kill(pid, 0);
		return true;
	} catch {
		return false;
	}
}

/** Makes this the one watcher of the machine, since two would take each errand twice; gives back what ends that. */
function alone(env: NodeJS.ProcessEnv): () => void {
	const path = join(machineDataDir(env), 'team', 'watch.pid');
	let other = 0;
	try {
		other = Number(readFileSync(path, 'utf8'));
	} catch {}
	if (other && other !== process.pid && isAlive(other)) throw new KalfaError(`process ${other} watches the errands of this machine already`);
	mkdirSync(dirname(path), { recursive: true });
	writeFileSync(path, String(process.pid));
	return () => rmSync(path, { force: true });
}

/** Keeps the machine from sleeping by itself: on macOS while it is on its charger. */
function stayAwake(env: NodeJS.ProcessEnv): ChildProcess | undefined {
	const [program, ...args] = process.platform === 'darwin' ? ['/usr/bin/caffeinate', '-s', '-w', String(process.pid)] : ['systemd-inhibit', '--what=idle', '--who=kalfa', '--why=It takes errands of its team', 'sleep', 'infinity'];
	if (process.platform !== 'darwin' && !onPath(env, program!)) return undefined;
	const child = spawn(program!, args, { env, stdio: 'ignore' });
	child.on('error', () => {});
	return child;
}

export function watchCommand(adapters: ReadonlyMap<string, Adapter>, gitHubOf: GitHubOf, hosts: WatcherHostOf = hostOf): Command {
	return {
		name: 'watch',
		audience: 'program',
		summary: 'Look for errands again and again; the service runs it',
		usage: '[--once]',
		async run(args, io) {
			const { values } = parseCommandArgs(args, { once: { type: 'boolean' } });
			const { env } = io;
			const { repository, folder } = requireTeam(env);
			const github = gitHubOf(folder ?? io.cwd, env);
			const machine = machineName(env).name;
			const log = (line: string) => printText(io, `${new Date().toISOString().slice(0, 19).replace('T', ' ')} ${line}`);
			const done = alone(env);
			const seen = nothingSeen();
			let [shown, awake, trouble]: [Shown | undefined, ChildProcess | undefined, string | undefined] = [undefined, undefined, undefined];
			try {
				for (;;) {
					// Read again each time: the user can change them while it runs.
					const team = requireTeam(env);
					const open = openTerms(team);
					if (open && !values.once) awake ??= stayAwake(env);
					else if (awake) awake = void awake.kill();
					try {
						await look({ github, repository, machine, open, host: hosts(team.host, env), adapters, env, now: () => new Date(), log }, seen);
						if (open) shown = await showMachine(github, repository, machine, open, atWork(env).length, new Date(), shown);
						if (trouble) log('GitHub answers again');
						trouble = undefined;
					} catch (error) {
						if (!(error instanceof KalfaError)) throw error;
						if (error.message !== trouble) log(error.message);
						trouble = error.message;
						if (!(error instanceof Unreachable)) seen.mark = undefined;
					}
					if (values.once) return 0;
					await sleep(EVERY_MS);
				}
			} finally {
				awake?.kill();
				done();
			}
		},
	};
}
