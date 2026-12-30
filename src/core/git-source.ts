// A git repository that kalfa takes files from, at one commit: a pinned
// third-party skill (third-party.ts), or Modules that the user added
// (module-dirs.ts). A checkout has no history, and nothing in it runs by itself.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, renameSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { KalfaError } from './errors.ts';

function git(args: string[], cwd: string): string {
	const out = spawnSync('git', args, { cwd, encoding: 'utf8' });
	if (out.status !== 0) throw new KalfaError(`git ${args.join(' ')}: ${out.stderr.trim() || `status ${out.status}`}`);
	return out.stdout.trim();
}

/** The folder of the checkouts of `source` under `root`. */
export const checkoutsOf = (root: string, source: string): string => join(root, 'sources', createHash('sha256').update(source).digest('hex').slice(0, 16));

/** Fetches `commit` of `source` into the new folder `dir`, without its history. */
export function fetchAt(dir: string, source: string, commit: string): void {
	const work = `${dir}.partial-${process.pid}`;
	rmSync(work, { recursive: true, force: true });
	mkdirSync(work, { recursive: true });
	try {
		git(['init', '-q'], work);
		git(['fetch', '-q', '--depth', '1', '--', source, commit], work);
		const fetched = git(['rev-parse', 'FETCH_HEAD'], work);
		if (fetched !== commit) throw new KalfaError(`${source}: fetched ${fetched}, not the pinned ${commit}`);
		git(['-c', 'advice.detachedHead=false', 'checkout', '-q', 'FETCH_HEAD'], work);
		rmSync(join(work, '.git'), { recursive: true, force: true });
		renameSync(work, dir);
	} catch (error) {
		rmSync(work, { recursive: true, force: true });
		throw error;
	}
}

/** The commit that `ref` is at `source` now; its default branch when left out. A full commit is itself. */
export function commitAt(source: string, ref = 'HEAD'): string {
	if (/^[0-9a-f]{40}$/.test(ref)) return ref;
	const found = git(['ls-remote', '--', source, ref, `${ref}^{}`], '/').split('\n').filter(Boolean).map((line) => line.split('\t'));
	// An annotated tag is not a commit; the line with ^{} is the commit it names.
	const commit = (found.find(([, name]) => name?.endsWith('^{}')) ?? found[0])?.[0];
	if (!commit) throw new KalfaError(`${source} has no ${ref}`);
	return commit;
}
