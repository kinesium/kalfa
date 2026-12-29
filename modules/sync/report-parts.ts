// What the session report says of the sync (ADR 0004): the place of the project
// between the two homes, how the sync stands, and what the other machines have.
import { sessionContext } from '../../src/core/memory/session-layers.ts';
import { isLeftBehind, isPersonalLeftBehind, PERSONAL_LEFT_BEHIND } from '../../src/core/memory/share.ts';
import type { ReportContext, ReportPart } from '../../src/core/report.ts';

/**
 * On a machine with a sync list, what a session has to know of its project's
 * place: that a Local project's memory stays here and how to share it, or that
 * a Shared one's has not moved yet. A Shared project in its place needs no line.
 */
function placePart({ project, env }: ReportContext): ReportPart {
	const { place, key } = sessionContext(env, project);
	if (!place.kind) return {};
	const notice = isPersonalLeftBehind(env) ? `kalfa: ${PERSONAL_LEFT_BEHIND}` : undefined;
	if (!key) return { notice };
	if (place.kind === 'local') {
		return {
			at: 'project',
			notice,
			context: 'This is a Local project: its memory, its Agent and its requests stay on this machine, and nothing of them goes into the Shared home. Only the Operator decides to share it (kalfa sync add).',
			summary: 'Local project: its memory stays on this machine (kalfa sync add shares it)',
		};
	}
	if (!isLeftBehind(env, key)) return { notice };
	const left = 'This project is on the sync list, but its memory is still in the Local home, so this session has none of it';
	return { at: 'project', context: `${left}. Tell the Operator; kalfa sync add shows what moves, and moves it with --yes after the Operator's yes.`, notice: [notice, `kalfa: ${left}: kalfa sync add moves it`].filter(Boolean).join('\n') };
}

/** The lines on the sync and on the other machines, which never give way to the harness's cap: what is not here yet, and what is in work elsewhere, decide how far the rest of the report can be trusted. */
function syncPart({ arrived }: ReportContext): ReportPart {
	if (!arrived) return {};
	const { line, short, held = [], machines = [], closed = [] } = arrived.view;
	return { at: 'sync', context: [line, ...held, ...machines, ...closed].join('\n'), summary: short, notice: short ? undefined : `kalfa: ${line}` };
}

export const syncParts = (context: ReportContext): ReportPart[] => [placePart(context), syncPart(context)];
