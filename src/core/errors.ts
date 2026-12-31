/** An error the operator can act on: the CLI prints its message, not a stack. */
export class KalfaError extends Error {
	override name = 'KalfaError';
}

/** The session host itself said no, so it did nothing. After any other fault of a call to it, what it was asked for can still come. */
export class HostRefused extends KalfaError {}
