// A handoff: the summary a harness wrote when it compacted a session that
// works on a Task. It is kept next to the Task Record (task-store.ts), in
// `checkpoints/<task>/<time>-<trigger>.md`, one file each, not in the record: a
// summary is long and can hold Markdown headings of its own. Only the newest few
// are kept; the last one tells where the session stood. Its name has its time,
// since the time of a file does not go to another machine.
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parse, stringify } from 'yaml';
import { KalfaError } from './errors.ts';
import { commitHome } from './memory/home.ts';
import { stateDir } from './private-dir.ts';
import { changeStore, markdownIn, taskStore } from './task-store.ts';

/** How many handoffs of one Task are kept. */
export const HANDOFFS_KEPT = 5;

export interface Handoff {
	task: string;
	trigger: string;
	/** ISO time of the compaction. */
	at: string;
	session?: string;
	summary: string;
	path: string;
}

/** `2026-11-12T20:05:07.123Z` → `20261112T200507Z`: sorts by time, safe in a file name. */
const stamp = (at: string) => `${at.slice(0, 19).replace(/[-:]/g, '')}Z`;
const STAMP = /^(\d{4})(\d\d)(\d\d)T(\d\d)(\d\d)(\d\d)Z-/;
const safe = (word: string) => word.replace(/[^A-Za-z0-9_-]+/g, '-') || 'unknown';

/** Writes the handoff and drops the oldest beyond HANDOFFS_KEPT. Returns its path. */
export function writeHandoff(root: string, handoff: Omit<Handoff, 'path'>, env: NodeJS.ProcessEnv): string {
	const name = `${stamp(handoff.at)}-${safe(handoff.trigger)}.md`;
	const header = { task: handoff.task, trigger: handoff.trigger, at: handoff.at, ...(handoff.session ? { session: handoff.session } : {}) };
	const text = `---\n${stringify(header).trimEnd()}\n---\n\n${handoff.summary.trim()}\n`;
	return changeStore(root, env, ({ main, layer, checkpoints }) => {
		const dir = join(checkpoints, handoff.task);
		const path = join(dir, name);
		const kept = [...new Set([...markdownIn(dir), name])].sort();
		const old = kept.slice(0, -HANDOFFS_KEPT).map((file) => join(dir, file));
		if (layer) {
			commitHome(layer.home, { write: [{ path, text }], remove: old }, `task ${handoff.task}: handoff (${layer.label})`);
			return path;
		}
		stateDir(main);
		mkdirSync(dir, { recursive: true });
		writeFileSync(path, text);
		for (const file of old) rmSync(file);
		return path;
	});
}

/** The time in the name of a handoff's file. */
function timeOf(name: string): number | undefined {
	const [, year, month, day, hour, minute, second] = STAMP.exec(name) ?? [];
	return year ? Date.parse(`${year}-${month}-${day}T${hour}:${minute}:${second}Z`) : undefined;
}

/** When each handoff of the repository was written, in ms. */
export function handoffTimes(root: string, env: NodeJS.ProcessEnv): number[] {
	const { checkpoints } = taskStore(root, env);
	if (!existsSync(checkpoints)) return [];
	return readdirSync(checkpoints).flatMap((task) => readdirSync(join(checkpoints, task)).flatMap((name) => timeOf(name) ?? []));
}

/** The newest handoff of the Task, or `undefined` when it has none or the file cannot be read. */
export function lastHandoff(root: string, task: string, env: NodeJS.ProcessEnv): Handoff | undefined {
	const dir = join(taskStore(root, env).checkpoints, task);
	const name = markdownIn(dir).at(-1);
	if (!name) return undefined;
	const path = join(dir, name);
	const read = handoffIn(readFileSync(path, 'utf8'));
	return read && { task, ...read, path };
}

/** What the text of a handoff says; none when it is not one. */
function handoffIn(text: string): Omit<Handoff, 'task' | 'path'> | undefined {
	const match = /^---\n([\s\S]*?)\n---\n\n?([\s\S]*)$/.exec(text);
	if (!match) return undefined;
	let header: Partial<Handoff> | null;
	try {
		header = parse(match[1]!) as Partial<Handoff> | null;
	} catch {
		return undefined;
	}
	if (!header?.trigger || !header.at) return undefined;
	return { trigger: String(header.trigger), at: String(header.at), session: header.session, summary: match[2]!.trim() };
}

/** Checks the text of a handoff that came from another machine. */
export function checkHandoff(text: string, path: string): void {
	if (!handoffIn(text)) throw new KalfaError(`${path}: a handoff starts with a header that has its trigger and its time`);
}
