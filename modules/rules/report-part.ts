// The rules in the session report (ADR 0003): each layer's Rule pack loads from
// the files its harness reads (src/core/rules/files.ts), and what no file holds
// comes here, with the rules that the sync changed after the harness had read
// its files.
import { sessionContext } from '../../src/core/memory/session-layers.ts';
import { givingList, plural, type ReportContext, type ReportPart, type SessionStart } from '../../src/core/report.ts';
import { ruleNews } from '../../src/core/rules/news.ts';
import { sessionRules } from '../../src/core/rules/session.ts';

/** The rules the harness cannot load from files, and those that the sync changed after it had read them, for the report. */
export function rulesPart({ harness }: SessionStart, { project, env, capabilities, rules: layouts = {}, arrived }: ReportContext): ReportPart {
	const part = sessionRules(project, env, harness, layouts, capabilities);
	const news = arrived?.packs && ruleNews(env, arrived.packs, sessionContext(env, project).layers, part.context);
	const texts = [news, part.context].filter((text) => text !== undefined);
	return {
		at: 'rules',
		context: texts.join('\n\n') || undefined,
		gives: texts.map((text) => givingList('rules', text, 'the rules', 'kalfa rules list')),
		summary: [part.inReport ? `${plural(part.inReport, 'rule')} in the report` : undefined, news ? 'rules changed on another machine' : undefined].filter(Boolean).join(' · ') || undefined,
		notice: part.notice,
	};
}
