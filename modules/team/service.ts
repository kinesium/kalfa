// The watcher as a service of the user's (ADR 0009): launchd starts it on macOS
// and systemd on Linux, at login and again whenever it ends, so that a machine
// takes errands with no window open. `kalfa team open` puts it there and
// `kalfa team close` takes it away.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, userInfo } from 'node:os';
import { dirname, join } from 'node:path';
import { KalfaError } from '../../src/core/errors.ts';
import { machineDataDir } from '../../src/core/machine-paths.ts';
import { programsOnPath } from '../../src/core/path-lookup.ts';

const LABEL = 'dev.kalfa.team';
const UNIT = 'kalfa-team.service';
/** What the watcher needs of the user's shell, beside its PATH. */
const KEPT = ['HOME', 'PATH', 'XDG_CONFIG_HOME', 'XDG_DATA_HOME', 'XDG_CACHE_HOME', 'SSH_AUTH_SOCK', 'GH_CONFIG_DIR'] as const;

export const logPath = (env: NodeJS.ProcessEnv): string => join(machineDataDir(env), 'team', 'watch.log');

const homeOf = (env: NodeJS.ProcessEnv): string => env.HOME || homedir();
const xml = (text: string): string => text.replace(/[&<>]/g, (each) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[each]!);
const variables = (env: NodeJS.ProcessEnv): [string, string][] => KEPT.flatMap((name) => (env[name] ? [[name, env[name]!] as [string, string]] : []));

export function launchAgent(program: string, env: NodeJS.ProcessEnv): string {
	const text = (value: string) => `<string>${xml(value)}</string>`;
	const key = (name: string, value: string) => `\t<key>${name}</key>\n\t${value}`;
	return [
		'<?xml version="1.0" encoding="UTF-8"?>',
		'<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">',
		'<plist version="1.0">',
		'<dict>',
		key('Label', text(LABEL)),
		key('ProgramArguments', `<array>${[program, 'team', 'watch'].map(text).join('')}</array>`),
		key('EnvironmentVariables', `<dict>${variables(env).map(([name, value]) => `<key>${name}</key>${text(value)}`).join('')}</dict>`),
		key('RunAtLoad', '<true/>'),
		key('KeepAlive', '<true/>'),
		key('ThrottleInterval', '<integer>30</integer>'),
		key('StandardOutPath', text(logPath(env))),
		key('StandardErrorPath', text(logPath(env))),
		'</dict>',
		'</plist>',
		'',
	].join('\n');
}

export function systemdUnit(program: string, env: NodeJS.ProcessEnv): string {
	const quoted = (text: string) => `"${text.replace(/["\\]/g, '\\$&').replaceAll('%', '%%')}"`;
	return [
		'[Unit]',
		'Description=kalfa takes the errands of a team',
		'',
		'[Service]',
		`ExecStart=${quoted(program)} team watch`,
		...variables(env).map(([name, value]) => `Environment=${quoted(`${name}=${value}`)}`),
		`StandardOutput=append:${logPath(env)}`,
		`StandardError=append:${logPath(env)}`,
		'Restart=always',
		'RestartSec=30',
		'',
		'[Install]',
		'WantedBy=default.target',
		'',
	].join('\n');
}

type Run = (program: string, args: readonly string[]) => void;

const running =
	(env: NodeJS.ProcessEnv): Run =>
	(program, args) => {
		try {
			execFileSync(program, args, { env, stdio: ['ignore', 'pipe', 'pipe'], encoding: 'utf8' });
		} catch (error) {
			const { stderr, message } = error as { stderr?: string; message: string };
			throw new KalfaError(`${program} ${args[0]}: ${(stderr?.trim() || message).split('\n', 1)[0]}`);
		}
	};

/** One that is not there needs no end. */
function tried(run: () => void): void {
	try {
		run();
	} catch {}
}

/** The service as this system has it: where its file goes, what is in it, and how it is started and ended. */
function serviceOf(env: NodeJS.ProcessEnv, platform: NodeJS.Platform) {
	const run = running(env);
	if (platform === 'darwin') {
		const [file, domain] = [join(homeOf(env), 'Library', 'LaunchAgents', `${LABEL}.plist`), `gui/${userInfo().uid}`];
		const end = () => tried(() => run('launchctl', ['bootout', `${domain}/${LABEL}`]));
		return { file, text: launchAgent, start: () => (end(), run('launchctl', ['bootstrap', domain, file])), end };
	}
	if (platform === 'linux') {
		const file = join(env.XDG_CONFIG_HOME || join(homeOf(env), '.config'), 'systemd', 'user', UNIT);
		const start = () => (run('systemctl', ['--user', 'daemon-reload']), run('systemctl', ['--user', 'enable', UNIT]), run('systemctl', ['--user', 'restart', UNIT]));
		return { file, text: systemdUnit, start, end: () => tried(() => run('systemctl', ['--user', 'disable', '--now', UNIT])) };
	}
	throw new KalfaError(`kalfa has no service on ${platform}; keep kalfa team watch running yourself`);
}

/** Puts the service there and starts it, anew where it runs already. */
export function startService(env: NodeJS.ProcessEnv, platform = process.platform): void {
	const [program] = programsOnPath(env, 'kalfa');
	if (!program) throw new KalfaError('kalfa is not on PATH, so the system cannot start it');
	const service = serviceOf(env, platform);
	mkdirSync(dirname(service.file), { recursive: true });
	mkdirSync(dirname(logPath(env)), { recursive: true });
	writeFileSync(service.file, service.text(program, env));
	service.start();
}

export function endService(env: NodeJS.ProcessEnv, platform = process.platform): void {
	const service = serviceOf(env, platform);
	if (!existsSync(service.file)) return;
	service.end();
	rmSync(service.file, { force: true });
}
