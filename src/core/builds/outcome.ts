import { KalfaError } from '../errors.ts';
import type { Pause, Step } from './state.ts';

/** The run stops, and the commit is not to blame. */
export class Paused extends KalfaError {
	readonly pause: Omit<Pause, 'since'>;
	constructor(pause: Omit<Pause, 'since'>) {
		super(pause.reason);
		this.pause = pause;
	}
}

/** The commit is to blame. */
export class Fell extends KalfaError {
	readonly step: Step;
	constructor(step: Step, reason: string) {
		super(reason);
		this.step = step;
	}
}

export const REFUSALS = ['follows-release', 'no-branch', 'in-develop', 'no-before', 'busy', 'other'] as const;

/** What was asked for is not done. */
export class RefusedBuild extends KalfaError {
	readonly reason: (typeof REFUSALS)[number];
	constructor(reason: (typeof REFUSALS)[number], message: string) {
		super(message);
		this.reason = reason;
	}
}
