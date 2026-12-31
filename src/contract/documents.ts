// The documents that a harness and kalfa exchange (ADR 0008, docs/contract.md):
// each is one JSON object with `protocol`. A field that kalfa does not know is
// left alone, so a harness can be newer than kalfa; one that kalfa needs and
// that is not there, or is of another kind, is refused with its name.
import { z } from 'zod';
import { CAPABILITIES, type Capability, DUTIES, type Duty, isCapability, isDuty } from '../core/capabilities.ts';
import { KalfaError } from '../core/errors.ts';
import { CORE_EVENTS, type CoreEvent, type CoreEventName, type DispatchResult } from '../core/events.ts';

/** Goes up when a harness or a host of before cannot read an answer, or kalfa its question. What is only added keeps it. */
export const PROTOCOL = 1;

/** A harness's name: part of file names and of settings. */
export const HARNESS_NAME = /^[a-z][a-z0-9-]{0,38}$/;

/** What a harness says of itself with each question. */
export interface HarnessSaid {
	name: string;
	/** Its Capabilities; a word that this kalfa does not know counts for nothing. */
	can: ReadonlySet<Capability>;
	/** What it does itself, so that the Modules for it stay out. */
	does: ReadonlySet<Duty>;
	/** The most characters of context it gives to the agent at one event. */
	cap?: number;
	/** Words in `can` and `does` that this kalfa does not know. */
	unknown: string[];
}

const words = z.array(z.string()).default([]);

const said = z.looseObject({
	protocol: z.int().positive(),
	harness: z.string().regex(HARNESS_NAME, 'a name is lower-case letters, digits and dashes'),
	can: words,
	does: words,
	cap: z.int().positive().optional(),
	cwd: z.string().startsWith('/', 'an absolute path'),
	sessionId: z.string().min(1).optional(),
});

const trigger = z.string().min(1);
const call = z.string().min(1).optional();
const FIELDS: { [Name in CoreEventName]: z.ZodRawShape } = {
	'session.start': { source: z.enum(['startup', 'resume', 'clear', 'compact', 'fork', 'handoff']), continues: z.string().min(1).optional() },
	'prompt.submit': { prompt: z.string(), typed: z.boolean().optional() },
	'command.before': { command: z.string(), tool: z.string().min(1).optional(), call },
	'file.before': { path: z.string().startsWith('/', 'an absolute path'), tool: z.string().min(1) },
	'tool.before': { tool: z.string().min(1), input: z.record(z.string(), z.unknown()), call },
	'question.before': { tool: z.string().min(1) },
	'tool.after': { tool: z.string().min(1), durationMs: z.number().nonnegative().optional() },
	'compact.before': { trigger, instructions: z.string().optional() },
	'compact.after': { trigger, summary: z.string() },
	'turn.end': {},
	'section.close': {},
	'task.close': {},
};

/** The events that a harness raises; kalfa raises the others itself, when an agent closes a Section or a Task. */
export const HARNESS_EVENTS = CORE_EVENTS.filter((name) => name !== 'section.close' && name !== 'task.close');

const eventBase = said.extend({ event: z.enum(HARNESS_EVENTS as [CoreEventName, ...CoreEventName[]]), transcript: z.string().min(1).optional(), subagent: z.boolean().optional() });

/** The text of a question as an object. */
function parsed(text: string): Record<string, unknown> {
	let data: unknown;
	try {
		data = JSON.parse(text);
	} catch (error) {
		throw new KalfaError(`the document on stdin is not JSON: ${(error as Error).message}`);
	}
	if (typeof data !== 'object' || data === null || Array.isArray(data)) throw new KalfaError('the document on stdin is no JSON object');
	const { protocol } = data as { protocol?: unknown };
	if (typeof protocol === 'number' && protocol > PROTOCOL) throw new KalfaError(`the harness speaks protocol ${protocol}, and this kalfa ${PROTOCOL}: update kalfa`);
	return data as Record<string, unknown>;
}

function checked<Shape extends z.ZodType>(schema: Shape, data: unknown, what: string): z.infer<Shape> {
	const result = schema.safeParse(data);
	if (!result.success) throw new KalfaError(`${what}: ${result.error.issues.map((issue) => `${issue.path.join('.') || '(top)'}: ${issue.message}`).join('; ')}`);
	return result.data;
}

function harnessOf({ harness, can, does, cap }: z.infer<typeof said>): HarnessSaid {
	const unknown = [...can.filter((word) => !isCapability(word)), ...does.filter((word) => !isDuty(word))];
	return { name: harness, can: new Set(can.filter(isCapability)), does: new Set(does.filter(isDuty)), ...(cap && { cap }), unknown };
}

/** An event as a harness raises it. */
export interface RaisedEvent {
	harness: HarnessSaid;
	event: CoreEvent;
}

/** `{ protocol, harness, can, does, cap, event, cwd, sessionId, transcript, subagent }` and the event's own fields (src/module.ts). */
export function readEvent(text: string): RaisedEvent {
	const data = parsed(text);
	const base = checked(eventBase, data, 'the event');
	const fields = checked(z.object(FIELDS[base.event]), data, `the event ${base.event}`);
	const { cwd, sessionId, transcript, subagent, harness, event: name } = base;
	return { harness: harnessOf(base), event: { harness, cwd, name, ...(sessionId && { sessionId }), ...(transcript && { transcript }), ...(subagent && { subagent }), ...fields } as CoreEvent };
}

/** Where a harness asks for its resources. */
export interface ResourceQuestion {
	harness: HarnessSaid;
	cwd: string;
	sessionId?: string;
}

/** `{ protocol, harness, can, does, cwd, sessionId }`. */
export function readQuestion(text: string): ResourceQuestion {
	const data = checked(said, parsed(text), 'the question');
	return { harness: harnessOf(data), cwd: data.cwd, sessionId: data.sessionId };
}

/** What kalfa answers an event with. Every list can be empty; `context` is for the agent, `notice` for the user alone. */
export interface EventAnswer {
	protocol: number;
	context: string[];
	/** Why the action is refused: the prompt starts no turn, the command does not run. */
	block: string[];
	/** With `block` on a prompt: kalfa answered it, so it is not kept and is no fault. */
	quiet: boolean;
	/** Why the turn ends here. */
	stop: string[];
	notice: string[];
	/** What the context of a session start holds, in one line for the user. */
	summary?: string;
	/** Events that a Module waits for in this session: raise the next one of each, also where the resources say that it needs no call. */
	wake: CoreEventName[];
}

export const answerOf = ({ context, block, quiet, stop, notice, summary }: DispatchResult, wake: CoreEventName[]): EventAnswer => ({ protocol: PROTOCOL, context, block, quiet, stop, notice, ...(summary && { summary }), wake });

/** The words of `can` and `does`, each with what it says. */
export const VOCABULARY = { can: CAPABILITIES, does: DUTIES } as const;
