// What agents learned and decided lately (ADR 0008): a rule or a record counts
// at once, and a person looks at it afterwards. Each write is a commit of the
// Memory home, so its history has what is new, and one of them can be taken back
// while nothing changed the same files since.
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { KalfaError } from '../errors.ts';
import { parsePackRule, parseSkill, SKILL_FILE } from '../rules/pack.ts';
import { formatPath } from './home-format.ts';
import { commitHome, LAYER_FOLDERS, shortestKey } from './home.ts';
import type { Place } from './homes.ts';
import { parseMemoryRecord } from './record.ts';

/** One file of a write: a rule, a skill, or a record by its type. */
export interface LearnedChange {
	kind: 'rule' | 'skill' | 'record';
	id: string;
	/** The layer's label: `personal`, or the project's key. */
	layer: string;
	change: 'added' | 'changed' | 'removed';
	/** What it says in one line, after the write, or before a removal; none for a file that cannot be read. */
	summary?: string;
}

export interface Learned {
	/** The commit, by which `kalfa memory undo` takes it back. */
	commit: string;
	at: string;
	/** What the write said of itself. */
	what: string;
	changes: LearnedChange[];
}

const CHANGES: Readonly<Record<string, LearnedChange['change']>> = { A: 'added', M: 'changed', D: 'removed' };

function git(home: string, args: readonly string[]): string {
	const { status, stdout, stderr } = spawnSync('git', [...args], { cwd: home, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
	if (status !== 0) throw new KalfaError(`${home}: git ${args[0]}: ${stderr.trim() || status}`);
	return stdout;
}

/** The layer of a path of the home, by its label, and the path in it: from the path alone, since a removal can leave no folder of the layer. */
function layerOfPath(path: string): { layer: string; inside: string[] } | undefined {
	const [top, ...parts] = path.split('/');
	if (top === 'personal') return { layer: 'personal', inside: parts };
	if (top !== 'projects') return undefined;
	const end = parts.findIndex((part, at) => at >= shortestKey(parts[0]) && (at === parts.length - 1 || LAYER_FOLDERS.has(part)));
	return end < 0 ? undefined : { layer: parts.slice(0, end).join('/'), inside: parts.slice(end) };
}

/** What a path of the home holds, when it is something that an agent learned; `isMain` is false for a file beside the text of a skill. */
function learnedAt(path: string): (Pick<LearnedChange, 'kind' | 'id' | 'layer'> & { isMain: boolean }) | undefined {
	const { layer, inside: [first = '', second, ...rest] } = layerOfPath(path) ?? { layer: '', inside: [] };
	if (!second && first.endsWith('.md')) return { kind: 'record', id: first.slice(0, -3), layer, isMain: true };
	if (first === 'rules' && second?.endsWith('.md') && !rest.length) return { kind: 'rule', id: second.slice(0, -3), layer, isMain: true };
	return first === 'skills' && second && rest.length ? { kind: 'skill', id: second, layer, isMain: rest.join('/') === SKILL_FILE } : undefined;
}

function summaryOf(text: string, { kind, id }: Pick<LearnedChange, 'kind' | 'id'>): string | undefined {
	try {
		if (kind === 'record') return parseMemoryRecord(text, id, id).header.summary;
		return kind === 'rule' ? parsePackRule(text, id, id).text.split('\n', 1)[0] : parseSkill(text, id, id).description;
	} catch {
		return undefined;
	}
}

/** The writes of one home since `since`, the newest first. */
function learnedIn(home: string, since: Date): Learned[] {
	if (!existsSync(join(home, '.git'))) return [];
	const log = git(home, ['log', `--since=${since.toISOString()}`, '--no-merges', '--no-renames', '--name-status', '--format=%x00%H%x09%cI%x09%s', '--', 'personal', 'projects']);
	return log.split('\0').filter(Boolean).flatMap((entry) => {
		const [head = '', ...lines] = entry.trim().split('\n').filter(Boolean);
		const [commit = '', at = '', what = ''] = head.split('\t');
		const changes = lines.flatMap((line): LearnedChange[] => {
			const [status = '', path = ''] = line.split('\t');
			const found = learnedAt(path);
			const change = CHANGES[status];
			if (!found?.isMain || !change) return [];
			const about = { kind: found.kind, id: found.id, layer: found.layer };
			const text = git(home, ['show', `${commit}${change === 'removed' ? '^' : ''}:${path}`]);
			return [{ ...about, change, summary: summaryOf(text, about) }];
		});
		return changes.length ? [{ commit, at: new Date(at).toISOString(), what, changes }] : [];
	});
}

/** What was learned in the homes that `place` reads since `since`, the newest first. */
export const learnedSince = ({ reads }: Place, since: Date): Learned[] => reads.flatMap((home) => learnedIn(home, since)).sort((a, b) => b.at.localeCompare(a.at));

/** Takes back the write `commit`: each rule, skill and record is again as it was before it. Refused for a commit with anything else in it, and when one of the files was changed since. The format of the home stays: other files can need it by now. */
export function undoLearned({ reads }: Place, commit: string): { what: string; files: number } {
	if (!/^[0-9a-f]{7,40}$/.test(commit)) throw new KalfaError(`'${commit}' is no commit; kalfa memory recent shows them`);
	const home = reads.find((each) => existsSync(join(each, '.git')) && spawnSync('git', ['cat-file', '-e', `${commit}^{commit}`], { cwd: each }).status === 0);
	if (!home) throw new KalfaError(`no Memory home of this place has the commit ${commit}; kalfa memory recent shows them`);
	const what = git(home, ['log', '-1', '--format=%s', commit]).trim();
	const files = git(home, ['diff-tree', '--no-commit-id', '--no-renames', '--name-status', '-r', '--root', commit])
		.trim()
		.split('\n')
		.filter(Boolean)
		.map((line) => line.split('\t') as [string, string])
		.filter(([, path]) => join(home, path) !== formatPath(home));
	if (!files.length || !files.every(([, path]) => learnedAt(path))) throw new KalfaError(`${commit.slice(0, 8)} ("${what}") is no write of rules or records alone, so it is not taken back; kalfa memory recent shows those that are`);
	const at = (ref: string, path: string) => git(home, ['show', `${ref}:${path}`]);
	for (const [status, path] of files) {
		const file = join(home, path);
		const [is, was] = [existsSync(file) ? readFileSync(file, 'utf8') : undefined, status === 'D' ? undefined : at(commit, path)];
		if (is !== was) throw new KalfaError(`${path} was changed after ${commit.slice(0, 8)} ("${what}"), so that one cannot be taken back alone; take the later change back first, or change the file with its command`);
	}
	const before = files.filter(([status]) => status !== 'A').map(([, path]) => ({ path: join(home, path), text: at(`${commit}^`, path) }));
	commitHome(home, { write: before, remove: files.filter(([status]) => status === 'A').map(([, path]) => join(home, path)) }, `undo: ${what}`);
	return { what, files: files.length };
}
