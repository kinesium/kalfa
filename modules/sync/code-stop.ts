// Why the unfinished code of another machine does not come to a checkout here,
// as a kind that a program can read beside the words for a person.
import { KalfaError } from '../../src/core/errors.ts';

/**
 * `here`: what the checkout here has stands in the way.
 * `both`: the branch here has commits that the other machine does not have, and that one went on too.
 * `gone`: it stands on commits that no one has.
 * `moved`: the other machine sent something else at this moment, so the same command again takes that.
 * `offline`: a remote did not give what is needed.
 */
export type StopKind = 'here' | 'both' | 'gone' | 'moved' | 'offline';

export class CodeStop extends KalfaError {
	override name = 'CodeStop';
	readonly kind: StopKind;

	constructor(kind: StopKind, message: string) {
		super(message);
		this.kind = kind;
	}
}
