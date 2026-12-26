// The refusal of a change that another program asks for: a reason that the
// program can read, in the JSON document in the place of the result, beside the
// message for a person.
import { KalfaError } from '../core/errors.ts';
import { UsageError } from './command.ts';
import type { Io } from './io.ts';
import { printJson, type RefusalJson, type RefusalReason } from './json.ts';

export class Refusal extends KalfaError {
	override name = 'Refusal';
	readonly reason: RefusalReason;
	/** The ids of the request threads that stand in the way. */
	readonly threads?: string[];

	constructor(reason: RefusalReason, message: string, threads?: string[]) {
		super(message);
		this.reason = reason;
		this.threads = threads;
	}
}

/** The refusal in the document; none for a wrong command line, which has the usage on stderr alone. */
export function refusedJson(error: unknown): RefusalJson | undefined {
	if (!(error instanceof KalfaError) || error instanceof UsageError) return undefined;
	return { reason: error instanceof Refusal ? error.reason : 'other', message: error.message, threads: error instanceof Refusal ? error.threads : undefined };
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
