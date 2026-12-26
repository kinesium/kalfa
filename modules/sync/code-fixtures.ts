// Two machines that share a home, each with a clone of one origin: the Shared
// project's code beside its memory, and a project that stays Local, for the
// tests of the code that goes from one machine to the other.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { chmodSync, mkdirSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { tempDir } from '../../test/helpers.ts';
import { commit, git } from './bundle-fixtures.ts';
import { noteTurn } from './checkout-store.ts';
import { type MachineSend, type MachineSent, sendMachine } from './machine-ref.ts';
import { CODE, CODE_FILE, MACHINES } from './machines.ts';
import { type Machine, refusedRead, twoMachines } from './sync-fixtures.ts';

export interface Place extends Machine {
	/** Its clone of the Shared project's origin, on main. */
	app: string;
	/** A turn ended in this checkout (its clone when not given), and what waits goes out. */
	turn(checkout?: string, options?: Partial<MachineSend>): Promise<MachineSent>;
	/** A worktree of the clone on a new branch from origin's main. */
	worktree(branch: string): string;
}

const URL = 'git@github.com:o/app.git';

/**
 * A clone of the bare repository `origin` whose URL is the one of a real host, so
 * the project has the same key in each checkout; an ssh of its own answers for
 * the host.
 */
export function cloneAs(origin: string, url: string, dir: string): string {
	mkdirSync(dirname(dir), { recursive: true });
	const ssh = `${origin}.ssh`;
	writeFileSync(ssh, `#!/bin/sh\nfor command; do :; done\ncase "$command" in\n\tgit-upload-pack*) exec git upload-pack '${origin}' ;;\n\tgit-receive-pack*) exec git receive-pack '${origin}' ;;\nesac\n`);
	chmodSync(ssh, 0o755);
	git(dirname(dir), '-c', `core.sshCommand=${ssh}`, 'clone', '-q', url, dir);
	git(dir, 'config', 'core.sshCommand', ssh);
	return dir;
}

/** A bare repository with one commit on main. */
export function originWith(root: string, name: string, files: Record<string, string>): string {
	const [seed, origin] = [join(root, `${name}-seed`), join(root, `${name}.git`)];
	mkdirSync(seed);
	git(seed, 'init', '-q', '-b', 'main');
	commit(seed, files, 'the base');
	git(root, 'clone', '-q', '--bare', seed, origin);
	return origin;
}

export async function twoPlaces(files: Record<string, string> = {}) {
	const world = await twoMachines();
	const origin = originWith(world.root, 'app', { '.gitignore': 'ignored/\n*.env\n', 'a.txt': 'one\ntwo\nthree\n', 'b.txt': 'b\n', ...files });
	const place = (machine: Machine): Place => {
		const app = cloneAs(origin, URL, join(machine.env.HOME!, 'work', 'app'));
		return {
			...machine,
			app,
			async turn(checkout = app, options = {}) {
				noteTurn(machine.home, checkout);
				return sendMachine(machine.env, { hostOf: () => undefined, ask: refusedRead, ...options });
			},
			worktree(branch) {
				const path = join(dirname(app), 'app.worktrees', branch.replace('/', '-'));
				git(app, 'worktree', 'add', '-q', '--no-track', '-b', branch, path, 'origin/main');
				return path;
			},
		};
	};
	return { ...world, origin, one: place(world.one), two: place(world.two), place: (name: string) => place(world.joins(name)) };
}

/** Puts another text in the first file of this name in what a machine says of itself on the remote, as a kalfa of another version writes it. */
export function says(bare: string, machine: string, file: string, from: RegExp, to: string): void {
	const ref = `${MACHINES}${machine}`;
	const env = { ...process.env, GIT_INDEX_FILE: join(tempDir(), 'index') };
	const run = (args: string[], input?: string) => execFileSync('git', ['-C', bare, '-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { env, input, encoding: 'utf8' }).trim();
	const path = run(['ls-tree', '-r', '--name-only', ref]).split('\n').find((each) => basename(each) === file)!;
	const text = run(['cat-file', 'blob', `${ref}:${path}`]);
	assert.match(text, from);
	run(['read-tree', ref]);
	run(['update-index', '--cacheinfo', `100644,${run(['hash-object', '-w', '--stdin'], `${text.replace(from, to)}\n`)},${path}`]);
	run(['update-ref', ref, run(['commit-tree', '-m', machine, run(['write-tree'])])]);
}

/** Every object of the remote `bare` as text, with its refs; the objects inside its Code bundles too, which stand on those of the project's `origin`. */
export function everyObject(bare: string, origin: string): string {
	// The names in a tree are text there too, between the bytes of the objects.
	const textOf = (dir: string): string => execFileSync('git', ['-C', dir, 'cat-file', '--batch-all-objects', '--batch'], { maxBuffer: 256 * 1024 * 1024 }).toString('utf8');
	const inside = tempDir();
	git(inside, 'init', '-q', '--bare');
	writeFileSync(join(inside, 'objects/info/alternates'), `${origin}/objects\n`);
	const refs = git(bare, 'for-each-ref', '--format=%(refname)', CODE).split('\n').filter(Boolean);
	for (const ref of refs) {
		const file = join(inside, 'code.bundle');
		writeFileSync(file, execFileSync('git', ['-C', bare, 'cat-file', 'blob', `${ref}:${CODE_FILE}`]));
		git(inside, 'bundle', 'unbundle', file);
	}
	return [git(bare, 'for-each-ref'), textOf(bare), textOf(inside)].join('\n');
}
