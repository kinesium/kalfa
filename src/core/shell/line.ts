// The commands that a shell line runs, read as the shell reads it: quotes over
// several lines, the body of a heredoc, a comment and a substitution are what
// they are there, so a text that only names a command is no command. Nothing is
// run or expanded. A word that an expansion can change is not `sure`, and what
// cannot be read ends the reading: the commands before it stay, and the rest is
// given as text. A command in a script, in `bash -c "…"`, in `eval`, or in
// a `$(…)` inside the body of a heredoc is not seen; the payments read such a
// text with the same reader, for which a word keeps the place of its expansions.
//
// Two guards read with it: that of a main session (modules/agents/main-guard.ts)
// and that of the payments (src/core/payments/line.ts).
//
// The reader in modules/guardrails/shell-rule.ts is another one on purpose: it
// looks for forms that skip the push check, and takes each line of a text for a
// command rather than miss one.

export interface Word {
	text: string;
	/** The command gets this very text. */
	sure: boolean;
	/** The text with `EXPANSION` where each expansion stands; only a word that has one has it. */
	template?: string;
}

/** What stands for an expansion in a text that is read as a shell line again. */
export const EXPANSION = '${_}';

/** The word as a text for a shell, which reads an expansion in it as one. */
export const asLine = ({ text, template }: Word): string => template ?? text;

/** What ends a command, which says whether the next one runs after it. A new line is a `;`. */
export type End = '&&' | '||' | '|' | '&' | ';';

export interface ShellCommand {
	words: Word[];
	/** What runs for it in a shell of its own: a subshell, or a substitution in one of its words. */
	inner: ShellCommand[][];
	/** Where its redirects lead; that of a heredoc is not `sure` when an expansion can change its body. */
	redirects: Word[];
	/** What a heredoc or a here-string gives it to read. */
	input?: Word;
	end: End;
}

export interface ShellText {
	commands: ShellCommand[];
	/** What was not read, from the start of the command in which the reading ended. */
	unread: string;
}

class Unreadable extends Error {}

const REDIRECT = /^(?:&>>|&>|<<<|<<-|<<|<>|<&|<\(|>\(|>>|>\||>&|<|>)/;

class Reader {
	readonly #text: string;
	readonly #home: string | undefined;
	#at = 0;
	/** Where the command of the outermost list begins that is read now. */
	#begun = 0;
	#unread = '';
	/** The heredocs whose bodies begin after this line. */
	#bodies: { word: Word; input: Word; quoted: boolean; tabs: boolean }[] = [];

	constructor(text: string, home: string | undefined) {
		this.#text = text;
		this.#home = home;
	}

	read(): ShellText {
		const commands: ShellCommand[] = [];
		try {
			this.#list(commands);
		} catch (error) {
			if (!(error instanceof Unreadable)) throw error;
			this.#unread += this.#text.slice(this.#begun);
		}
		return { commands, unread: this.#unread };
	}

	#is(text: string): boolean {
		return this.#text.startsWith(text, this.#at);
	}

	/** Reads commands into `commands`, up to the end, or as a `nested` list up to its closing parenthesis. */
	#list(commands: ShellCommand[], nested = false): void {
		let [words, inner, redirects]: [Word[], ShellCommand[][], Word[]] = [[], [], []];
		let input: Word | undefined;
		const close = (end: End, length: number) => {
			if (words.length || inner.length) commands.push({ words, inner, redirects, ...(input && { input }), end });
			[words, inner, redirects, input] = [[], [], [], undefined];
			this.#at += length;
			if (!nested) this.#begun = this.#at;
		};
		while (this.#at < this.#text.length) {
			const char = this.#text[this.#at]!;
			if (char === '\n') {
				close(';', 1);
				this.#readBodies();
				if (!nested) this.#begun = this.#at;
			} else if (/\s/.test(char)) this.#at++;
			else if (this.#is('\\\n')) this.#at += 2;
			else if (char === '#') this.#at = this.#lineEnd();
			else if (char === ')') {
				close(';', 1);
				if (nested) return;
			} else if (this.#is('((')) {
				this.#skipParentheses();
				words.push({ text: '((', sure: false });
			} else if (char === '(') {
				// After a word it is a function, a pattern of a `case` or no shell at all.
				if (words.length) throw new Unreadable();
				this.#at++;
				inner.push(this.#nested());
			} else if (REDIRECT.test(this.#text.slice(this.#at, this.#at + 3))) input = this.#redirect(words, inner, redirects) ?? input;
			else if (this.#is('&&')) close('&&', 2);
			else if (this.#is('||')) close('||', 2);
			else if (char === '|') close('|', this.#is('|&') ? 2 : 1);
			else if (char === '&') close('&', 1);
			else if (char === ';') close(';', 1);
			else {
				const word = this.#word(inner);
				const isDescriptor = /^\d+$/.test(word.text) && /[<>]/.test(this.#text[this.#at] ?? '');
				if (!isDescriptor) words.push(word);
				if (words[0]?.text === 'function') throw new Unreadable();
			}
		}
		if (nested) throw new Unreadable();
		close(';', 0);
	}

	#nested(): ShellCommand[] {
		const commands: ShellCommand[] = [];
		this.#list(commands, true);
		return commands;
	}

	#lineEnd(): number {
		const end = this.#text.indexOf('\n', this.#at);
		return end < 0 ? this.#text.length : end;
	}

	#readBodies(): void {
		for (const { word, input, quoted, tabs } of this.#bodies) {
			while (this.#at < this.#text.length) {
				const whole = this.#text.slice(this.#at, this.#lineEnd());
				const line = tabs ? whole.replace(/^\t+/, '') : whole;
				this.#at = Math.min(this.#lineEnd() + 1, this.#text.length);
				if (line === word.text) break;
				input.text += `${line}\n`;
				if (!quoted && /[$`]/.test(line)) word.sure = input.sure = false;
			}
		}
		this.#bodies = [];
	}

	/** Reads a redirect, and gives what the command reads from it where the line holds that. */
	#redirect(words: Word[], inner: ShellCommand[][], redirects: Word[]): Word | undefined {
		const [operator] = REDIRECT.exec(this.#text.slice(this.#at, this.#at + 3))!;
		this.#at += operator.length;
		if (operator.endsWith('(')) {
			inner.push(this.#nested());
			words.push({ text: operator, sure: false });
			return undefined;
		}
		while (/[ \t]/.test(this.#text[this.#at] ?? '')) this.#at++;
		const from = this.#at;
		const target = this.#word(inner);
		redirects.push(target);
		if (operator === '<<<') return target;
		if (operator !== '<<' && operator !== '<<-') return undefined;
		const input: Word = { text: '', sure: true };
		this.#bodies.push({ word: target, input, quoted: this.#text.slice(from, this.#at) !== target.text, tabs: operator === '<<-' });
		return input;
	}

	#word(inner: ShellCommand[][]): Word {
		const start = this.#at;
		let [text, template, sure] = ['', '', true];
		const add = (part: string, inTemplate = part) => {
			text += part;
			template += inTemplate;
		};
		while (this.#at < this.#text.length) {
			const char = this.#text[this.#at]!;
			if (/[\s;&|<>)]/.test(char)) break;
			if (char === "'") add(this.#through("'"));
			else if (char === '"') {
				const quoted = this.#doubleQuoted(inner);
				add(quoted.text, asLine(quoted));
				sure &&= quoted.sure;
			} else if (char === '\\') {
				if (!this.#is('\\\n')) add(this.#text[this.#at + 1] ?? '');
				this.#at += 2;
			} else if (char === '$' || char === '`') {
				const kept = this.#expansion(inner, false);
				add(kept ?? '', kept ?? EXPANSION);
				sure &&= kept !== undefined;
			} else if (char === '(') {
				// `name()` is a function, whose body does not run here; any other one is an array or a pattern.
				if (/^\(\s*\)/.test(this.#text.slice(this.#at))) throw new Unreadable();
				this.#skipParentheses();
				sure = false;
			} else if (char === '~' && this.#at === start) {
				this.#at++;
				const isOwn = this.#home !== undefined && /^(?:[/\s;&|)]|$)/.test(this.#text.slice(this.#at, this.#at + 1));
				add(isOwn ? this.#home! : '~');
				sure &&= isOwn;
			} else {
				if (/[*?[{]/.test(char)) sure = false;
				add(char);
				this.#at++;
			}
		}
		return { text, sure, ...(template !== text && { template }) };
	}

	/** The text from the character here up to the next `end`, and the place after it. */
	#through(end: string): string {
		const from = this.#at + 1;
		const to = this.#text.indexOf(end, from);
		if (to < 0) throw new Unreadable();
		this.#at = to + 1;
		return this.#text.slice(from, to);
	}

	#doubleQuoted(inner: ShellCommand[][]): Word {
		let [text, template, sure] = ['', '', true];
		const add = (part: string, inTemplate = part) => {
			text += part;
			template += inTemplate;
		};
		this.#at++;
		while (this.#at < this.#text.length) {
			const char = this.#text[this.#at]!;
			if (char === '"') {
				this.#at++;
				return { text, sure, ...(template !== text && { template }) };
			}
			if (char === '\\') {
				const next = this.#text[this.#at + 1] ?? '';
				if (next !== '\n') add(/[$`"\\]/.test(next) ? next : `\\${next}`);
				this.#at += 2;
			} else if (char === '$' || char === '`') {
				const kept = this.#expansion(inner, true);
				add(kept ?? '', kept ?? EXPANSION);
				sure &&= kept !== undefined;
			} else {
				add(char);
				this.#at++;
			}
		}
		throw new Unreadable();
	}

	/** Passes a `$` or a backquote: the text that stays of it, or none for an expansion, whose commands go into `inner`. */
	#expansion(inner: ShellCommand[][], quoted: boolean): string | undefined {
		if (this.#text[this.#at] === '`') {
			const { commands, unread } = new Reader(this.#backquoted(), this.#home).read();
			inner.push(commands);
			this.#unread += unread;
			return undefined;
		}
		this.#at++;
		const next = this.#text[this.#at] ?? '';
		if (this.#is('((')) this.#skipParentheses();
		else if (next === '(') {
			this.#at++;
			inner.push(this.#nested());
		} else if (next === '{') this.#skipBraces();
		else if (!quoted && next === "'") this.#skipEscaped("'");
		else if (!quoted && next === '"') return '';
		else {
			const [name] = /^(?:[a-z_]\w*|[\d?@*#!$-])/i.exec(this.#text.slice(this.#at, this.#at + 256)) ?? [];
			if (!name) return '$';
			this.#at += name.length;
		}
		return undefined;
	}

	#backquoted(): string {
		const from = this.#at + 1;
		this.#skipEscaped('`');
		return this.#text.slice(from, this.#at - 1).replace(/\\([`\\$])/g, '$1');
	}

	/** Goes past the quote `end` that closes the one here, over what a backslash escapes. */
	#skipEscaped(end: string): void {
		for (let at = this.#at + 1; at < this.#text.length; at++) {
			if (this.#text[at] === '\\') at++;
			else if (this.#text[at] === end) {
				this.#at = at + 1;
				return;
			}
		}
		throw new Unreadable();
	}

	/** Goes past a pair and all in it, where quotes hide what they hold. */
	#skipPair(open: string, close: string): void {
		for (let depth = 0; this.#at < this.#text.length; ) {
			const char = this.#text[this.#at]!;
			if (char === '\\') this.#at += 2;
			else if (char === "'") this.#through("'");
			else if (char === '"') this.#skipEscaped('"');
			else {
				this.#at++;
				if (char === open) depth++;
				else if (char === close && --depth === 0) return;
			}
		}
		throw new Unreadable();
	}

	#skipParentheses(): void {
		this.#skipPair('(', ')');
	}

	#skipBraces(): void {
		this.#skipPair('{', '}');
	}
}

/** The shell line `text`; `home` is what a `~` stands for. */
export const readShell = (text: string, home?: string): ShellText => new Reader(text.replace(/\r\n/g, '\n'), home).read();
