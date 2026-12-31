// What the Module `team` does in a session (ADR 0009): one that works on an
// errand hears at each start of its context how to speak to its people, and at
// the close of its Task that these wait for the answer. An agent's shell is
// refused the commands that open a machine.
import type { EventOf, HandlerResult } from '../../src/core/events.ts';
import { hostSessionOf } from '../../src/core/host-session.ts';
import type { HandlerContext } from '../../src/core/modules.ts';
import { errandOfSession, readWords } from './held.ts';
import { howTo } from './words.ts';

export function sessionStart(_event: EventOf<'session.start'>, { env }: HandlerContext): HandlerResult | undefined {
	const held = errandOfSession(env, hostSessionOf(env));
	if (!held || held.ends) return undefined;
	return { context: `This session works on errand ${held.number} of ${held.by}, "${held.title}" (kalfa team show ${held.number}). ${howTo(held)}` };
}

export function taskClose({ task }: EventOf<'task.close'>, { env }: HandlerContext): HandlerResult | undefined {
	const held = errandOfSession(env, hostSessionOf(env));
	if (!held || held.ends || held.task !== task) return undefined;
	const { saidAt } = readWords(env, held.number);
	if (saidAt !== undefined && saidAt >= held.promptedAt) return undefined;
	return { context: `${held.by} has no answer to errand ${held.number} yet: give it now with kalfa team answer ${held.number}, the text on stdin.` };
}

/** What can stand between two words of a command line: blanks, quotes, and a line that goes on. */
const GAP = `["'\\\\\\s]+`;
const OWNERS = new RegExp(`\\bteam${GAP}(join|open|close|leave)\\b(?![^;|&\\n]*\\s(?:--dry-run|--help|-h)\\b)`);

export function refuseOwners({ command }: EventOf<'command.before'>): HandlerResult | undefined {
	const word = OWNERS.exec(command)?.[1];
	if (!word) return undefined;
	return { block: `kalfa team refused: kalfa team ${word} is the user's alone, since it says whom this machine works for. Tell the user what to run and why; kalfa team open --dry-run shows the terms and is free. A text that only names the command goes in a file (Write tool), not on the command line.` };
}
