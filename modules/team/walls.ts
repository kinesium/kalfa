// The walls around an errand's session (ADR 0009): folders that its owner shut
// can be neither read nor written there, whatever the harness and the agent do,
// since the system refuses it. The checkout around the worktree can be read, and
// of it only git's own folder is written, so what the owner left open there
// stays as it is. The session cannot reach the host either, which could type
// into every other terminal. macOS has sandbox-exec for it, Linux bubblewrap.
// They keep an agent out of what is not meant for it; whoever wants to get out
// may find a way, so a machine is opened only to people one would lend it to.
import { execFileSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, realpathSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { onPath } from '../../src/core/path-lookup.ts';

export interface Walls {
	/** Folders that are shut. */
	shut: readonly string[];
	/** The worktree of the errand and the main checkout around it, open also inside a shut folder. */
	worktree: string;
	main: string;
	/** The sockets of the session host. */
	sockets: readonly string[];
}

const TRIAL_MS = 10_000;

function works(program: string, args: readonly string[]): boolean {
	try {
		execFileSync(program, args, { stdio: 'ignore', timeout: TRIAL_MS });
		return true;
	} catch {
		return false;
	}
}

/** Why this machine can put up no walls; none when it can. */
export function whyNoWalls(env: NodeJS.ProcessEnv, platform = process.platform): string | undefined {
	if (platform === 'darwin') return works('/usr/bin/sandbox-exec', ['-p', '(version 1)(allow default)', '/usr/bin/true']) ? undefined : 'sandbox-exec does not work here';
	if (platform !== 'linux') return `kalfa knows no walls on ${platform}`;
	if (!onPath(env, 'bwrap')) return 'bwrap is not on PATH (the package bubblewrap)';
	return works('bwrap', ['--dev-bind', '/', '/', 'true']) ? undefined : 'bwrap does not work here: the system may forget to allow user namespaces (kernel.apparmor_restrict_unprivileged_userns)';
}

/** The folder as the system knows it, or as it is named where it is not there. */
function real(path: string): string {
	try {
		return realpathSync(path);
	} catch {
		return path;
	}
}

/** The folders above `path`, up to the root. */
function above(path: string): string[] {
	const parent = dirname(path);
	return parent === path ? [] : [parent, ...above(parent)];
}

const quoted = (path: string): string => `"${path.replace(/["\\]/g, '\\$&')}"`;

/** The walls as sandbox-exec reads them, where a later rule goes over an earlier one. */
export function seatbelt({ shut, worktree, main, sockets }: Walls): string {
	const rule = (what: string, kind: string, paths: readonly string[]): string[] => (paths.length ? [`(${what} ${paths.map((path) => `(${kind} ${quoted(path)})`).join(' ')})`] : []);
	const [folder, checkout] = [real(worktree), real(main)];
	return [
		'(version 1)',
		'(allow default)',
		// ps has rights of its own, and macOS refuses such programs in a sandbox. Many tools ask it what runs; sudo stays refused.
		'(allow process-exec (literal "/bin/ps") (with no-sandbox))',
		...rule('deny file-read* file-write*', 'subpath', shut.map(real)),
		// Whoever goes to a folder asks for the name of each one above it.
		...rule('allow file-read-metadata', 'literal', [...new Set([...above(folder), ...above(checkout)])]),
		...rule('allow file-read*', 'subpath', [checkout]),
		...rule('deny file-write*', 'subpath', [checkout]),
		...rule('allow file-read* file-write*', 'subpath', [folder, join(checkout, '.git')]),
		...sockets.map((socket) => `(deny network-outbound (remote unix-socket (path-literal ${quoted(real(socket))})))`),
		'',
	].join('\n');
}

/** The walls as arguments of bubblewrap, where a later one goes over an earlier one: a shut folder is an empty one. */
export function bubblewrap({ shut, worktree, main, sockets }: Walls): string[] {
	const [folder, checkout] = [real(worktree), real(main)];
	return [
		...['--dev-bind', '/', '/'],
		...shut.map(real).filter((path) => existsSync(path)).flatMap((path) => ['--tmpfs', path]),
		...['--ro-bind', checkout, checkout],
		...['--bind', join(checkout, '.git'), join(checkout, '.git')],
		...['--bind', folder, folder],
		...sockets.map(real).filter((path) => existsSync(path)).flatMap((path) => ['--ro-bind', '/dev/null', path]),
		'--die-with-parent',
	];
}

const word = (text: string): string => `'${text.replaceAll("'", `'\\''`)}'`;

export interface Starter {
	harness: string;
	env?: Readonly<Record<string, string>>;
	/** None where the owner has none. */
	walls?: Walls;
}

/** Writes the program that starts the harness for an errand, with its variables and behind its walls, into `dir`; returns its path. It has the name of the harness, by which a session host knows what runs in it. */
export function writeStarter(dir: string, { harness, env = {}, walls }: Starter, platform = process.platform): string {
	mkdirSync(dir, { recursive: true });
	let before = '';
	if (walls && platform === 'darwin') {
		const profile = join(dir, 'walls.sb');
		writeFileSync(profile, seatbelt(walls));
		before = `/usr/bin/sandbox-exec -f ${word(profile)} `;
	} else if (walls) {
		before = `bwrap ${bubblewrap(walls).map(word).join(' ')} -- `;
	}
	const program = join(dir, harness);
	writeFileSync(program, ['#!/bin/sh', ...Object.entries(env).map(([name, value]) => `export ${name}=${word(value)}`), `exec ${before}${harness} "$@"`, ''].join('\n'));
	// The variables may hold a key.
	chmodSync(program, 0o700);
	return program;
}
