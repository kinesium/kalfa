// The payments in a shell line, by the list of steps.ts. The line is read as the
// shell reads it (core/shell), so a text that only names a payment is none. Unlike
// the guard of a main session, this one takes what is not certain for a payment
// once the program is: a wrong refusal costs a question, a wrong pass costs money.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { type ShellCommand, readShell, type Word } from '../shell/line.ts';
import { ASSIGNMENT, placedCommands, programAt, within, WRAPPERS } from '../shell/program.ts';
import { mayPay } from './filter.ts';
import { FREE_PROVIDERS, PASS_ON } from './own-steps.ts';
import { isOneAddress, paidRequest, readCurl } from './request.ts';
import type { PaymentCommand, PaymentSteps } from './steps.ts';

/** What the line can buy. */
export interface Payment {
	/** The step, such as `hcloud server create`. */
	name: string;
	buys: string;
	/** Why no question can be asked for the line as it stands; none when it is one payment with its values written out. */
	unaskable?: string;
}

const SEVERAL = 'the payment shares its line with something else, or a loop, a pipe, a substitution or a second address is in it';
const EXPANDED = 'an expansion or a file of options makes a part of the payment, so the line does not show what is bought';
const UNREAD = 'kalfa cannot read the whole line';

const SHELLS: ReadonlySet<string> = new Set(['sh', 'bash', 'zsh', 'dash']);
const HELP: ReadonlySet<string> = new Set(['--help', '-help', '-h']);
/** The values with which a flag is off. */
const OFF: ReadonlySet<string> = new Set(['0', 'f', 'F', 'false', 'False', 'FALSE', 'none']);

const isOption = ({ text }: Word): boolean => text.startsWith('-');
/** Whether an expansion can make any word of it; `--env=$X` stays the option that it is. */
const isOpen = ({ text, sure }: Word): boolean => !sure && !/^-[^=]+=/.test(text);
const isNamed = ({ text }: Word, wanted: string): boolean => text === wanted || (wanted.includes('/') && text.replace(/\/$/, '').endsWith(`/${wanted}`));

/** Whether `words` are the subcommands that `args` name, in this order. The word after an option can be its value or a subcommand, so both are tried. */
function areNamed(args: readonly Word[], [wanted, ...rest]: readonly string[]): boolean {
	if (wanted === undefined) return true;
	for (const [at, word] of args.entries()) {
		if (isOpen(word) || (isNamed(word, wanted) && areNamed(args.slice(at + 1), rest))) return true;
		if (!isOption(word) && !(at > 0 && isOption(args[at - 1]!))) return false;
	}
	return false;
}

/** The value of the flag `--name` or `--name=value` in `args`: whether it is there, for certain or as far as one can tell. */
function hasFlag(args: readonly Word[], flag: string, certain: boolean): boolean {
	const [name, wanted] = flag.replace(/^-+/, '').split(/=(.*)/s);
	return args.some((word, at) => {
		if (!certain && isOpen(word)) return true;
		const [, given, value] = /^--?([^=]+)(?:=(.*))?$/s.exec(word.text) ?? [];
		if (given !== name) return false;
		if (wanted === undefined) return value === undefined || (word.sure ? !OFF.has(value) : !certain);
		const said = value === undefined ? args[at + 1] : { text: value, sure: word.sure };
		return said !== undefined && (said.sure ? said.text === wanted : !certain);
	});
}

/** Whether the command only shows its help. After an option the word can be a value of it. */
const asksHelp = (args: readonly Word[]): boolean => args.some((word, at) => word.sure && HELP.has(word.text) && !(at > 0 && isOption(args[at - 1]!)));

/** Whether an apply of Terraform in the folder can buy something: all but the providers that are known to be free, and a folder that cannot be read. */
function hasPaidProvider(args: readonly Word[], start: string | undefined): boolean {
	const chdir = args.find(({ text }) => /^--?chdir=/.test(text));
	const dir = chdir ? within(start, { text: chdir.text.replace(/^[^=]*=/, ''), sure: chdir.sure }) : start;
	const lock = dir === undefined ? undefined : join(dir, '.terraform.lock.hcl');
	if (!lock || !existsSync(lock)) return true;
	const providers = [...readFileSync(lock, 'utf8').matchAll(/^provider "(?:[^"/]+\/)?([^"/]+\/[^"/]+)"/gm)].map(([, name]) => name!);
	return !providers.length || providers.some((name) => !FREE_PROVIDERS.has(name));
}

function isPayment({ words, flags, unless, 'by-provider': byProvider }: PaymentCommand, args: readonly Word[], dir: string | undefined): boolean {
	if (!areNamed(args, words) || asksHelp(args)) return false;
	if (!flags.every((flag) => hasFlag(args, flag, false)) || unless.some((flag) => hasFlag(args, flag, true))) return false;
	return !byProvider || hasPaidProvider(args, dir);
}

/** What a program runs that stands in its own words: the text after `sh -c`, or the command that it hands on. */
function handedOn(program: string, args: readonly Word[]): { text: Word } | { words: readonly Word[] } | undefined {
	if (SHELLS.has(program)) {
		for (let at = 0; args[at] && /^[-+]/.test(args[at]!.text); at++) {
			const { text } = args[at]!;
			if (/^-[a-zA-Z]*c[a-zA-Z]*$/.test(text)) return args[at + 1] && { text: args[at + 1]! };
			if (/^[-+][oO]$/.test(text)) at++;
		}
		return undefined;
	}
	const word = PASS_ON.get(program);
	const at = word === undefined ? -1 : args.findIndex(({ text }) => text === word);
	const separator = args.findIndex(({ text }) => text === '--');
	return at < 0 ? undefined : { words: args.slice((separator < 0 ? at : separator) + 1) };
}

/** Where the program can stand. Which options of a wrapper take a value is not known, so behind one it can be each word. */
function programPlaces(words: readonly Word[]): number[] {
	const at = programAt(words);
	const isWrapped = words[at]?.text === 'timeout' || (isOption(words[at] ?? { text: '', sure: true }) && words.slice(0, at).some(({ text }) => WRAPPERS.has(text)));
	return isWrapped ? words.map((_, place) => place).slice(at) : [at];
}

const nameOf = ({ text }: Word): string => text.split('/').at(-1)!;

class LineReader {
	readonly #steps: PaymentSteps;
	readonly #home: string | undefined;

	constructor(steps: PaymentSteps, home: string | undefined) {
		this.#steps = steps;
		this.#home = home;
	}

	*payments(text: string, dir: string | undefined): Generator<Payment> {
		const { commands, unread } = readShell(text, this.#home);
		for (const { command, dir: here } of placedCommands(commands, dir, this.#home)) yield* this.#in(command.words, here, text);
		if (unread && mayPay(unread, this.#steps)) yield { name: 'a step in a line that cannot be read', buys: 'something, as its words say', unaskable: UNREAD };
	}

	*#in(words: readonly Word[], dir: string | undefined, line: string): Generator<Payment> {
		for (const at of programPlaces(words)) {
			const [program, ...args] = words.slice(at);
			if (!program?.sure) continue;
			const name = nameOf(program);
			const on = handedOn(name, args);
			if (on) {
				yield* 'text' in on ? this.payments(on.text.text, dir) : this.#in(on.words, dir, line);
				continue;
			}
			const step = this.#steps.commands.find((each) => each.program === name && isPayment(each, args, dir));
			if (step) yield { name: [name, ...step.words, ...step.flags].join(' '), buys: step.buys };
			const request = name === 'curl' ? paidRequest(readCurl(args), this.#steps.requests, line) : undefined;
			if (request) yield { name: `a POST to ${request.url}`, buys: request.buys };
		}
	}

	/** Why the line is not one payment with its values written out; none when it is. A `cd <folder> &&` before it is free. */
	unaskable(text: string): string | undefined {
		const { commands, unread } = readShell(text, this.#home);
		if (unread) return UNREAD;
		const [first, second] = commands;
		const moves = first?.end === '&&' && first.words.length === 2 && first.words[0]!.text === 'cd';
		const step = moves ? second : first;
		if (!step || commands.length > (moves ? 2 : 1) || step.end !== ';' || commands.some(({ inner }) => inner.length)) return SEVERAL;
		const around = [...(moves ? first.words : []), ...commands.flatMap(({ redirects }) => redirects)];
		return around.every(({ sure }) => sure) ? this.#hidden(step.words) : EXPANDED;
	}

	#hidden(words: readonly Word[]): string | undefined {
		const at = programAt(words);
		const [program, ...args] = words.slice(at);
		// An assignment can hold a secret, which is not to be written out.
		if (!program?.sure || words.slice(0, at).some(({ text, sure }) => !sure && !ASSIGNMENT.test(text))) return EXPANDED;
		const on = handedOn(nameOf(program), args);
		if (on && 'text' in on) return args.every(({ sure }) => sure) ? this.unaskable(on.text.text) : EXPANDED;
		if (on) return args.slice(0, args.length - on.words.length).every(({ sure }) => sure) ? this.#hidden(on.words) : EXPANDED;
		if (nameOf(program) !== 'curl') return args.every(({ sure }) => sure) ? undefined : EXPANDED;
		const { urls, headers, unclear } = readCurl(args);
		if (unclear || args.some((word) => !word.sure && !headers.has(word))) return EXPANDED;
		return urls.length === 1 && isOneAddress(urls[0]!) && !args.some(({ text }) => text === '--next' || text === '-:') ? undefined : SEVERAL;
	}
}

/** The payment in the shell line `line`, run in the folder `cwd`; `home` is what a `~` stands for. */
export function paymentIn(line: string, cwd: string, home: string | undefined, steps: PaymentSteps): Payment | undefined {
	const reader = new LineReader(steps, home);
	const [first, ...others] = reader.payments(line, cwd);
	if (!first) return undefined;
	const unaskable = first.unaskable ?? (others.length ? SEVERAL : reader.unaskable(line));
	return { ...first, ...(unaskable && { unaskable }) };
}
