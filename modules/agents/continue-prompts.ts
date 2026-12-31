// What `kalfa agents continue` types into the session that goes on with a Task
// of another machine. A new session gets what every worker or orchestrator gets
// at its start, and one that had the Task before learns that it is not where it
// left it. Each prompt is one line, since the session host types it, and begins
// as every prompt of kalfa does (isAgentPrompt).
import type { HostSession } from '../../src/core/host-session.ts';
import { afterOf } from '../../src/core/task-after.ts';
import type { WorkMode } from '../../src/core/work-mode.ts';
import { type Brought, codeWords } from '../sync/api.ts';
import type { AwayWork } from './continue-look.ts';
import { ORCHESTRATOR_LINE } from './orchestrator.ts';
import { MAIN_STARTER, mainStarterWords, workLines } from './start.ts';
import { NAMED_CLOSE_LINE, NAMED_WORKER_LINE, readTask, WORKER_LINE } from './worker.ts';

const plural = (n: number, word: string): string => `${n} ${word}${n === 1 ? '' : 's'}`;

/** What the session finds in its checkout. */
export interface CodeHere {
	branch: string;
	/** What came from the other machine, when something did. */
	brought?: Pick<Brought, 'bundle' | 'applied'>;
	/** How many commits origin has that are not in the checkout. */
	ahead: number;
}

export interface PromptOf {
	work: AwayWork;
	/** How the Task goes on now, which its Note can say otherwise than its record (src/core/mode-in-work.ts). */
	mode?: WorkMode;
	agent: string;
	/** Who gets the result. */
	starter: HostSession;
	/** Whether it has the Task from before. */
	isBack: boolean;
	code?: CodeHere;
	/** The Tasks that the other machines still have of the parts of this one. */
	partsAway: readonly string[];
	/** A session here leads the work that it is a part of. */
	isPart?: boolean;
}

function codeLines(from: string, { branch, brought, ahead }: CodeHere): string[] {
	return [
		...(brought ? [`Its code came into this checkout from ${from}: ${codeWords(brought.bundle) || 'the commits that origin has'}.`] : []),
		...(brought?.applied.kept ? [`What this checkout had before is kept under ${brought.applied.kept}.`] : []),
		...(ahead ? [`origin has ${plural(ahead, 'commit')} on ${branch} that are not here: join them before you go on (git merge origin/${branch}).`] : []),
	];
}

const partLines = (parts: readonly string[]): string[] =>
	parts.length ? [`These parts are still on another machine: ${parts.join(', ')}. The user's step for this Task is the yes for them too: bring each one here with kalfa agents continue <part>, which starts its worker.`] : [];

/** The prompt that has the session go on. */
export function continuePrompt({ work, mode, agent, starter, isBack, code, partsAway, isPart }: PromptOf): string {
	const { record, role, from: { machine } } = work;
	const { id, header } = record;
	const where = code ? `, in this checkout on branch ${code.branch}` : '';
	return [
		isBack
			? `kalfa ${role}: Task ${id} is back in this session${where}: ${machine} had it since you last worked on it, and the user has it go on here now. What you know of it is old, and files that you read can be others now.`
			: `kalfa ${role}: this session of Agent ${agent} goes on with Task ${id}, which ${machine} had until now${where}. The user asked for that.`,
		readTask(id),
		...workLines({ kind: header.kind, mode, after: afterOf(record), leads: !!header.parts?.length, isPart }, role, !!code),
		...(code ? codeLines(work.codeOn, code) : []),
		...partLines(partsAway),
		'Go on from its Next.',
		...(role === 'orchestrator' ? [ORCHESTRATOR_LINE] : code ? [WORKER_LINE] : [NAMED_WORKER_LINE, NAMED_CLOSE_LINE]),
		header.thread ? "The close reports to the thread's own session, which answers the thread." : `The close reports to ${starter.id === MAIN_STARTER ? mainStarterWords(agent) : `session ${starter.id}`}.`,
	].join(' ');
}
