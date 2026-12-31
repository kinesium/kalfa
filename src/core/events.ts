// The moments of a session as the core runs them: those of src/module.ts, which
// a Module written elsewhere sees too, and what only kalfa's own handlers give
// back. An Adapter turns a harness hook into one of these; Modules handle them
// and never see a harness payload.
import type { Answer, EventName, EventOf } from '../module.ts';
import type { ContextPart } from './context-fit.ts';

export type { CompactTrigger, EventOf, SessionStartSource } from '../module.ts';

export const CORE_EVENTS = ['session.start', 'prompt.submit', 'command.before', 'file.before', 'tool.before', 'question.before', 'tool.after', 'compact.before', 'compact.after', 'turn.end', 'section.close', 'task.close'] as const satisfies readonly EventName[];

export type CoreEventName = EventName;

export function isCoreEventName(name: string): name is CoreEventName {
	return (CORE_EVENTS as readonly string[]).includes(name);
}

export type CoreEvent = EventOf<CoreEventName>;

/** What a handler gives back. */
export interface HandlerResult extends Answer {
	/** The parts of `context` that can give way when the context of all handlers passes the harness's cap (context-fit.ts). */
	gives?: readonly ContextPart[];
	/**
	 * Context that can come with a later event as well. The Dispatcher asks for it after every handler has run,
	 * and not when one of them blocks or stops the event; `room` is what the others leave of the harness's cap, in characters.
	 */
	background?: (room: number) => Background | undefined;
	/**
	 * What is asked last before the action may run, since the answer is spent once it is given: why the action is refused, or none.
	 * The Dispatcher asks it after every handler has run, and not when one of them blocks the event.
	 */
	lastly?: () => string | undefined;
}

/** What a handler adds in the room that is left. */
export interface Background {
	context?: string;
	notice?: string;
	/** Runs once the harness has the output, so what was given is taken away then and not before. */
	given?: () => void;
}

/** The merged result of all handlers for one event. */
export interface DispatchResult {
	context: string[];
	/** What the context lost to stay under the harness's cap, in one line, which the agent reads too. */
	cut?: string;
	block: string[];
	/** Every block asked to be quiet. */
	quiet: boolean;
	stop: string[];
	notice: string[];
	/** What the session report holds, in one line for the user; a harness that shows that itself leaves it out. */
	summary?: string;
	/** What the one who hands the result to the harness runs after it (`Background.given`). */
	given: (() => void)[];
}

/** What the user reads: the line of the session report first. */
export const noticesOf = ({ summary, notice }: Pick<DispatchResult, 'summary' | 'notice'>): string[] => (summary ? [summary, ...notice] : notice);

/** The context of all handlers as one text, the one a harness's cap counts. */
export const contextText = (context: readonly string[]): string => context.join('\n\n');

export const BLOCKING_EVENTS: ReadonlySet<CoreEventName> = new Set(['prompt.submit', 'command.before', 'file.before', 'tool.before', 'question.before']);
// A `block` of a prompt gives the text back as unsent in some harnesses (Claude
// Code), which holds the prompts the session host has waiting; a `stop` does not.
export const STOPPING_EVENTS: ReadonlySet<CoreEventName> = new Set(['tool.after', 'prompt.submit']);
