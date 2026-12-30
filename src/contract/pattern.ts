// The filter of an event (`matches` in a `module.yaml`) for a harness that is
// written in JavaScript: a POSIX extended regular expression, which the shim
// gives to bash, as one of JavaScript with the flag `u`.

/** The classes of POSIX, as they stand between brackets. */
const CLASSES: Readonly<Record<string, string>> = {
	alnum: '\\p{L}\\p{N}',
	alpha: '\\p{L}',
	digit: '0-9',
	lower: '\\p{Ll}',
	upper: '\\p{Lu}',
	punct: '\\p{P}\\p{S}',
	space: '\\s',
	blank: ' \\t',
};

/** A set between brackets, where a backslash is itself and a `]` that comes first too; `end` is the place after it. */
function setFrom(pattern: string, start: number): { text: string; end: number } {
	let at = start + 1;
	let text = '[';
	if (pattern[at] === '^') text += pattern[at++];
	if (pattern[at] === ']') {
		text += '\\]';
		at++;
	}
	while (at < pattern.length && pattern[at] !== ']') {
		const name = /^\[:([a-z]+):\]/.exec(pattern.slice(at))?.[1];
		if (name) {
			text += CLASSES[name] ?? '';
			at += name.length + 4;
		} else {
			text += pattern[at] === '\\' || pattern[at] === '[' ? `\\${pattern[at]}` : pattern[at];
			at++;
		}
	}
	return { text: `${text}]`, end: at + 1 };
}

const SYNTAX = /[\^$\\.*+?()[\]{}|/]/;

/** `pattern` for `new RegExp(…, 'u')`. */
export function toJavaScript(pattern: string): string {
	let text = '';
	for (let at = 0; at < pattern.length; ) {
		if (pattern[at] === '[') {
			const set = setFrom(pattern, at);
			text += set.text;
			at = set.end;
		} else if (pattern[at] === '\\' && at + 1 < pattern.length) {
			// The flag `u` refuses an escape of a character that needs none.
			text += SYNTAX.test(pattern[at + 1]!) ? pattern.slice(at, at + 2) : pattern[at + 1];
			at += 2;
		} else text += pattern[at++];
	}
	return text;
}
