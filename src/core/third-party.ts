// Third-party skills: fetched at the commit a Module pins, kept in a machine
// cache, and installed with the Module's Overlay appended. APM cannot keep an
// Overlay next to the upstream skill (see the APM spike Log), so kalfa composes
// the skill itself. The cache never changes a commit's content; the build
// state records each skill's hash, so a cache changed on disk is refused.
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { readTree, type SkillBundle } from './build.ts';
import { KalfaError } from './errors.ts';
import { checkoutsOf, fetchAt } from './git-source.ts';
import type { ModuleSource, ThirdPartySkill } from './module-source.ts';

export function cacheRoot(env: NodeJS.ProcessEnv): string {
	const base = env.XDG_CACHE_HOME || (env.HOME ? join(env.HOME, '.cache') : undefined);
	if (!base) throw new KalfaError('neither XDG_CACHE_HOME nor HOME is set; kalfa has no cache folder');
	return join(base, 'kalfa');
}

/** The checkout of `source` at `commit` in the cache; fetched once, never when `offline`. */
export function checkoutAt(cache: string, source: string, commit: string, offline = false): string {
	const dir = join(checkoutsOf(cache, source), commit);
	if (existsSync(dir)) return dir;
	if (offline) throw new KalfaError(`${source} at ${commit.slice(0, 12)} is not fetched yet; run kalfa setup build`);
	fetchAt(dir, source, commit);
	return dir;
}

/** One hash over a skill's paths and contents. */
export function treeHash(files: Map<string, Buffer>): string {
	const hash = createHash('sha256');
	for (const [path, content] of [...files].sort(([a], [b]) => (a < b ? -1 : 1))) {
		hash.update(`${path}\0${createHash('sha256').update(content).digest('hex')}\n`);
	}
	return hash.digest('hex');
}

export interface FetchedSkill {
	bundle: SkillBundle;
	/** The upstream skill's hash, before the Overlay. */
	sha256: string;
}

/** The pinned skill with the Module's Overlay appended to its SKILL.md. */
export function composeThirdParty(source: ModuleSource, pin: ThirdPartySkill, cache: string, offline = false): FetchedSkill {
	const dir = join(checkoutAt(cache, pin.source, pin.commit, offline), pin.path);
	if (!existsSync(join(dir, 'SKILL.md'))) throw new KalfaError(`${pin.source} at ${pin.commit.slice(0, 12)}: no SKILL.md in ${pin.path}`);
	const files = readTree(dir);
	const sha256 = treeHash(files);
	if (pin.overlay) {
		const upstream = files.get('SKILL.md')!.toString('utf8');
		const overlay = readFileSync(join(source.dir, pin.overlay), 'utf8');
		const marker = `<!-- kalfa Overlay from the Module '${source.name}' -->`;
		files.set('SKILL.md', Buffer.from(`${upstream.replace(/\n*$/, '\n')}\n${marker}\n\n${overlay}`));
	}
	return { bundle: { name: pin.name, files }, sha256 };
}
