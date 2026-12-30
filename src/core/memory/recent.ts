// What agents learned and decided lately (ADR 0008): a rule or a record counts
// at once, and a person looks at it afterwards. Each write is a commit of the
// Memory home, so its history has what is new, and one of them can be taken back
// while nothing changed the same files since.
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { KalfaError } from '../errors.ts';
import { parsePackRule, parseSkill, SKILL_FILE } from '../rules/pack.ts';
import { allLayers, commitHome, type Layer } from './home.ts';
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

/** What a path of the home holds, when it is something that an agent learned. */
function learnedAt(path: string, layers: readonly { layer: Layer; folder: string }[]): Pick<LearnedChange, 'kind' | 'id' | 'layer'> | undefined {
	const found = layers.filter(({ folder }) => path.startsWith(`${folder}/`)).sort((a, b) => b.folder.length - a.folder.length)[0];
	if (!found) return undefined;
	const { label: layer } = found.layer;
	const [first = '', second, ...rest] = path.slice(found.folder.length + 1).split('/');
	if (!second && first.endsWith('.md')) return { kind: 'record', id: first.slice(0, -3), layer };
	if (first === 'rules' && second?.endsWith('.md') && !rest.length) return { kind: 'rule', id: second.slice(0, -3), layer };
	return first === 'skills' && second && rest.join('/') === SKILL_FILE ? { kind: 'skill', id: second, layer } : undefined;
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
	const layers = allLayers(home).map((layer) => ({ layer, folder: layer.dir.slice(home.length + 1) }));
	const log = git(home, ['log', `--since=${since.toISOString()}`, '--no-merges', '--no-renames', '--name-status', '--format=%x00%H%x09%cI%x09%s', '--', ...new Set(layers.map(({ folder }) => folder))]);
	return log.split('\0').filter(Boolean).flatMap((entry) => {
		const [head = '', ...lines] = entry.trim().split('\n').filter(Boolean);
		const [commit = '', at = '', what = ''] = head.split('\t');
		const changes = lines.flatMap((line): LearnedChange[] => {
			const [status = '', path = ''] = line.split('\t');
			const about = learnedAt(path, layers);
			const change = CHANGES[status];
			if (!about || !change) return [];
			const text = git(home, ['show', `${commit}${change === 'removed' ? '^' : ''}:${path}`]);
			return [{ ...about, change, summary: summaryOf(text, about) }];
		});
		return changes.length ? [{ commit, at: new Date(at).toISOString(), what, changes }] : [];
	});
}

/** What was learned in the homes that `place` reads since `since`, the newest first. */
export const learnedSince = ({ reads }: Place, since: Date): Learned[] => reads.flatMap((home) => learnedIn(home, since)).sort((a, b) => b.at.localeCompare(a.at));

/** Takes back the write `commit`: each file is again as it was before it. Refused when one of them was changed since. */
export function undoLearned({ reads }: Place, commit: string): { what: string; files: number } {
	if (!/^[0-9a-f]{7,40}$/.test(commit)) throw new KalfaError(`'${commit}' is no commit; kalfa memory recent shows them`);
	const home = reads.find((each) => existsSync(join(each, '.git')) && spawnSync('git', ['cat-file', '-e', `${commit}^{commit}`], { cwd: each }).status === 0);
	if (!home) throw new KalfaError(`no Memory home of this place has the commit ${commit}; kalfa memory recent shows them`);
	const what = git(home, ['log', '-1', '--format=%s', commit]).trim();
	const files = git(home, ['diff-tree', '--no-commit-id', '--no-renames', '--name-status', '-r', '--root', commit]).trim().split('\n').filter(Boolean).map((line) => line.split('\t') as [string, string]);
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
