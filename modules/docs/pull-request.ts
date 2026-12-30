// The gate before a pull request is opened: the branch has a Log, or its body
// says why it needs none. A `Docs: none — <reason>` line in the body skips the
// gate on purpose, on record in the pull request.
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { EventOf, HandlerResult } from '../../src/core/events.ts';
import { loadProject, type Project } from '../../src/core/project.ts';
import { checkBranch, defaultBranch, originRepo } from './gate.ts';
import { docsSkipReason, isPrCreate, parsePrCreate } from './pr-command.ts';

export interface DocsSettings {
	logs: string[];
	base?: string;
}

export const HOW_TO_PASS =
	'Write the Log (`kalfa docs draft --out <dir>` drafts it from the Task Record), commit and push it, then retry. To skip on purpose, add a line `Docs: none — <reason>` to the PR body.';

/** The gate before a pull request is opened; `settingsOf` gives the Module's settings in the repository the pull request is made from. */
export function gatePullRequest(event: EventOf<'command.before'>, project: Project | undefined, settingsOf: (project: Project) => DocsSettings): HandlerResult | undefined {
	if (!isPrCreate(event.command)) return undefined;
	const pr = parsePrCreate(event.command);
	// A `cd <dir> &&` prefix makes the PR from that directory's repository.
	const dir = resolve(event.cwd, pr.cdDir ?? '.');
	const target = pr.cdDir ? loadProject(dir) : project;
	if (!target?.file?.modules.includes('docs')) return undefined;

	const bodyFile = pr.bodyFile && resolve(dir, pr.bodyFile);
	const skip = docsSkipReason(event.command + (bodyFile && existsSync(bodyFile) ? `\n${readFileSync(bodyFile, 'utf8')}` : ''));
	if (skip) return { notice: `kalfa docs: Definition of Done skipped: ${skip}` };

	const origin = originRepo(dir);
	if (pr.repo && origin?.toLowerCase() !== pr.repo.toLowerCase()) {
		return { notice: `kalfa docs: not checked; --repo ${pr.repo} is not this repository's origin (${origin ?? 'none'}).` };
	}
	try {
		const { logs, base } = settingsOf(target);
		// `--head owner:branch` names a fork's branch; the local name is after the colon.
		const verdict = checkBranch({ dir, logGlobs: logs, base: pr.base ?? base ?? defaultBranch(dir), head: pr.head?.split(':').at(-1) });
		if (verdict.ok) return undefined;
		return { block: `kalfa docs: the Definition of Done is not met (${verdict.range}): ${verdict.problem}. ${HOW_TO_PASS}` };
	} catch (error) {
		// In scope but not judgeable: refuse, and say why. The skip line still works.
		return { block: `kalfa docs could not check this branch: ${(error as Error).message}. ${HOW_TO_PASS}` };
	}
}
