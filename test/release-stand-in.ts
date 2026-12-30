// GitHub as the scripts of a release see it, played by an object: one release
// commit whose pull request is merged into main, with good results, until a test
// changes it.
import type { GitHub } from '../scripts/release-github.ts';

export const RELEASE = 'a'.repeat(40);
export const MERGE = 'b'.repeat(40);
export const OTHER = 'c'.repeat(40);

export interface Status {
	state: string;
	context: string;
	description?: string;
}

export const good = (): Status[] => [
	{ state: 'success', context: 'release/review' },
	{ state: 'success', context: 'release/checks' },
];

export class StandIn implements GitHub {
	tags = new Set<string>();
	published = new Set<string>();
	trees: Record<string, string> = { [RELEASE]: 'files', [MERGE]: 'files', [OTHER]: 'files' };
	versions: Record<string, unknown> = { [RELEASE]: '1.2.3', [OTHER]: '1.2.3' };
	statuses: Record<string, Status[]> = { [RELEASE]: good() };
	pulls = [{ merged_at: '2026-12-30T16:00:00Z' as string | null, merge_commit_sha: MERGE, base: { ref: 'main' }, head: { ref: 'release/1.2.3', sha: RELEASE, repo: { full_name: 'kinesium/kalfa' } } }];
	runs = [{ event: 'push', head_sha: RELEASE, run_number: 1, status: 'completed', conclusion: 'success' as string | null }];

	get(path: string): unknown {
		const { pathname, searchParams } = new URL(path, 'https://github.example/');
		const asked = pathname.replace('/repos/kinesium/kalfa/', '');
		const [, tag] = /^git\/ref\/tags\/(.+)$/.exec(asked) ?? [];
		if (tag) return this.tags.has(tag) ? { ref: `refs/tags/${tag}` } : undefined;
		const [, release] = /^releases\/tags\/(.+)$/.exec(asked) ?? [];
		if (release) return this.published.has(release) ? { tag_name: release } : undefined;
		const [, commit] = /^git\/commits\/(\w+)$/.exec(asked) ?? [];
		if (commit) return { tree: { sha: this.trees[commit] } };
		const [, judged] = /^commits\/(\w+)\/statuses$/.exec(asked) ?? [];
		if (judged) return this.statuses[judged] ?? [];
		if (asked === 'contents/package.json') {
			const at = searchParams.get('ref') ?? '';
			return at in this.versions ? { content: Buffer.from(JSON.stringify({ version: this.versions[at] })).toString('base64') } : undefined;
		}
		if (asked === 'pulls') return this.pulls.filter(({ head }) => `kinesium:${head.ref}` === searchParams.get('head'));
		if (asked === 'actions/workflows/ci.yml/runs') return { workflow_runs: this.runs };
		throw new Error(`the stand-in does not know ${path}`);
	}

	post(path: string, body: unknown): unknown {
		const [, commit] = /^repos\/kinesium\/kalfa\/statuses\/(\w+)$/.exec(path) ?? [];
		if (!commit) throw new Error(`the stand-in takes nothing at ${path}`);
		(this.statuses[commit] ??= []).unshift(body as Status);
		return body;
	}
}
