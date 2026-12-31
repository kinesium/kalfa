// The refusal of a change that another program asks for: a reason that the
// program can read, in the JSON document in the place of the result, beside the
// message for a person.
import { KalfaError } from '../core/errors.ts';
import { UsageError } from './command.ts';
import type { Io } from './io.ts';
import { printJson, type RefusalJson, type RefusalReason } from './json.ts';

/** What stands in the way, by its id: request threads, or a Task. */
export type InTheWay = Pick<RefusalJson, 'threads' | 'task'>;

export class Refusal extends KalfaError {
	override name = 'Refusal';
	readonly reason: RefusalReason;
	readonly inTheWay: InTheWay;

	constructor(reason: RefusalReason, message: string, inTheWay: InTheWay = {}) {
		super(message);
		this.reason = reason;
		this.inTheWay = inTheWay;
	}
}

/** The refusal in the document; none for a wrong command line, which has the usage on stderr alone. */
export function refusedJson(error: unknown): RefusalJson | undefined {
	if (!(error instanceof KalfaError) || error instanceof UsageError) return undefined;
	return error instanceof Refusal ? { reason: error.reason, message: error.message, ...error.inTheWay } : { reason: 'other', message: error.message };
}

/** Runs the change `action`; with `json` its refusal is a document too. */
export function orRefusal<T>(io: Io, action: string, json: boolean | undefined, run: () => T): T {
	try {
		return run();
	} catch (error) {
		const refused = json && refusedJson(error);
		if (refused) printJson(io, { action, written: false, refused });
		throw error;
	}
}
