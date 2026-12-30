// A repository whose origin moved, as when it changes its owner: its key is
// another one then, and so is the folder of its memory. The next session in it
// takes the memory, and the Agent that owns it, along to the new key. Two things
// stop that and are told: memory under both keys, which a person has to join,
// and a sync list that does not share the new key, since the other machines
// would lose what the old one shared.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { registryPath } from '../agents.ts';
import { filesBelow } from '../files-below.ts';
import { commitHome, projectLayerOfKey } from './home.ts';
import { homeOfKey } from './homes.ts';

/** The registry of Agents with the repository `to` in the place of `from`. */
function renamed(text: string, from: string, to: string): string {
	const key = new RegExp(`(?<![\\w./-])${from.replace(/[.]/g, '\\.')}(?![\\w./-])`, 'g');
	return text.replace(key, to);
}

/** Moves the memory of the project `from` to `to`; returns what to tell the user, or nothing when there was none. */
export function followOrigin(env: NodeJS.ProcessEnv, from: string, to: string): string | undefined {
	const home = homeOfKey(env, from);
	const [old, now] = [projectLayerOfKey(home, from), projectLayerOfKey(home, to)];
	const files = filesBelow(old.dir);
	if (!files.length) return undefined;
	const moved = `the origin of this repository moved from ${from} to ${to}`;
	if (homeOfKey(env, to) !== home) return `kalfa: ${moved}, and the sync list shares only one of them, so its memory stays under ${from}; change sync-list: in the machine settings to share ${to} too`;
	if (existsSync(now.dir) && filesBelow(now.dir).length) return `kalfa: ${moved}, and both have memory (${old.dir} and ${now.dir}); move the files of the first by hand where you still need them`;
	const registry = registryPath(home);
	const agents = existsSync(registry) ? readFileSync(registry, 'utf8') : '';
	const next = renamed(agents, from, to);
	commitHome(
		home,
		{
			copy: files.map((file) => ({ path: join(now.dir, file), from: join(old.dir, file) })),
			remove: files.map((file) => join(old.dir, file)),
			...(next !== agents && { write: [{ path: registry, text: next }] }),
		},
		`the origin of ${from} moved to ${to}`,
	);
	return `kalfa: ${moved}; its memory moved along`;
}
