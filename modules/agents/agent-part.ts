// The line of the session report that says whose session this is (ADR 0005).
import { sessionAgentLine } from '../../src/core/agents.ts';
import { sessionContext } from '../../src/core/memory/session-layers.ts';
import type { ReportContext, ReportPart } from '../../src/core/report.ts';

/** The session's Agent and role in one line, and what does not fit in the registry. */
export function agentPart({ project, env }: ReportContext): ReportPart {
	const { agent, notes } = sessionContext(env, project);
	const notice = notes.map((n) => `kalfa: agents: ${n}`).join('\n') || undefined;
	if (!agent) return { notice };
	return { at: 'agent', context: `This session: ${sessionAgentLine(agent)}.`, summary: `Agent ${agent.agent.name}${agent.role ? ` (${agent.role})` : ''}`, notice };
}
