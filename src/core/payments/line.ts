// The payments in a shell line, by the list of steps.ts. The line is read as the
// shell reads it (core/shell), so a text that only names a payment is none. Unlike
// the guard of a main session, this one takes what is not certain for a payment
// once the program is: a wrong refusal costs a question, a wrong pass costs money.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { asLine, readShell, type ShellCommand, type Word } from '../shell/line.ts';
import { placedCommands, within } from '../shell/program.ts';
import { mayPay } from './filter.ts';
import { FREE_PROVIDERS } from './own-steps.ts';
import { isOneAddress, paidRequest, readCurl } from './request.ts';
import { isOption, nameOf, type Run, runsOf, writtenBy } from './runners.ts';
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
const REPEATED = 'a program before the payment, such as xargs, find or watch, can run it more than once or with words that the line does not show';
const UNREAD = 'kalfa cannot read the whole line';

const HELP: ReadonlySet<string> = new Set(['--help', '-help', '-h']);
/** The values with which a flag is off. */
const OFF: ReadonlySet<string> = new Set(['0', 'f', 'F', 'false', 'False', 'FALSE', 'none']);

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

/** Why the line is not one command with its redirects written out; none when it is. A `cd <folder> &&` before it is free. */
function sharing(commands: readonly ShellCommand[]): string | undefined {
	const [first, second] = commands;
	const moves = first?.end === '&&' && first.words.length === 2 && first.words[0]!.text === 'cd';
	const step = moves ? second : first;
	if (!step || commands.length > (moves ? 2 : 1) || step.end !== ';' || commands.some(({ inner }) => inner.length)) return SEVERAL;
	return [...(moves ? first.words : []), ...commands.flatMap(({ redirects }) => redirects)].every(({ sure }) => sure) ? undefined : EXPANDED;
}

/** Why the arguments do not show what is bought; none when they do. */
function hiding(program: string, args: readonly Word[]): string | undefined {
	if (program !== 'curl') return args.every(({ sure }) => sure) ? undefined : EXPANDED;
	const { urls, headers, unclear } = readCurl(args);
	if (unclear || args.some((word) => !word.sure && !headers.has(word))) return EXPANDED;
	return urls.length === 1 && isOneAddress(urls[0]!) && !args.some(({ text }) => text === '--next' || text === '-:') ? undefined : SEVERAL;
}

const because = (why: string | undefined, payment: Payment): Payment => (why === undefined ? payment : { ...payment, unaskable: why });

class LineReader {
	readonly #steps: PaymentSteps;
	readonly #home: string | undefined;
	/** The line runs on this machine, so its folders can be read. */
	readonly #isHere: boolean;

	constructor(steps: PaymentSteps, home: string | undefined, isHere = true) {
		this.#steps = steps;
		this.#home = home;
		this.#isHere = isHere;
	}

	/** The payments in `text`, where `input` is what a shell or a program in it reads. */
	*payments(text: string, dir: string | undefined, input?: Word): Generator<Payment> {
		const { commands, unread } = readShell(text, this.#home);
		const why = unread ? UNREAD : sharing(commands);
		for (const { command, dir: here, from } of placedCommands(commands, dir, this.#home)) {
			const given = command.input ?? (from ? writtenBy(from) : input);
			for (const payment of this.#in(command.words, here, text, given)) yield because(why, payment);
		}
		if (unread && mayPay(unread, this.#steps)) yield { name: 'a step in a line that cannot be read', buys: 'something, as its words say', unaskable: UNREAD };
	}

	#in(words: readonly Word[], dir: string | undefined, line: string, input: Word | undefined): Payment[] {
		const runs = [...runsOf(words, input)];
		const paidBy = (handsOn: boolean) => runs.filter((run) => run.handsOn === handsOn).flatMap((run) => [...this.#run(run, dir, line, input)]);
		const paid = paidBy(false);
		return paid.length ? paid : paidBy(true);
	}

	*#run({ what, isHidden, isRepeated, isElsewhere }: Run, dir: string | undefined, line: string, input: Word | undefined): Generator<Payment> {
		const reader = isElsewhere ? new LineReader(this.#steps, this.#home, false) : this;
		const why = isRepeated ? REPEATED : isHidden ? EXPANDED : undefined;
		for (const payment of 'text' in what ? reader.payments(asLine(what.text), dir, input) : reader.#step(what.words, dir, line)) yield because(why, payment);
	}

	*#step([program, ...args]: readonly Word[], dir: string | undefined, line: string): Generator<Payment> {
		const name = nameOf(program!);
		const why = hiding(name, args);
		const step = this.#steps.commands.find((each) => each.program === name && this.#isPayment(each, args, dir));
		if (step) yield because(why, { name: [name, ...step.words, ...step.flags].join(' '), buys: step.buys });
		const request = name === 'curl' ? paidRequest(readCurl(args), this.#steps.requests, line) : undefined;
		if (request) yield because(why, { name: `a POST to ${request.url}`, buys: request.buys });
	}

	#isPayment({ words, flags, unless, 'by-provider': byProvider }: PaymentCommand, args: readonly Word[], dir: string | undefined): boolean {
		if (!areNamed(args, words) || asksHelp(args)) return false;
		if (!flags.every((flag) => hasFlag(args, flag, false)) || unless.some((flag) => hasFlag(args, flag, true))) return false;
		return !byProvider || !this.#isHere || hasPaidProvider(args, dir);
	}
}

/** The payment in the shell line `line`, run in the folder `cwd`; `home` is what a `~` stands for. */
export function paymentIn(line: string, cwd: string, home: string | undefined, steps: PaymentSteps): Payment | undefined {
	const [first, ...others] = new LineReader(steps, home).payments(line, cwd);
	return first && because(first.unaskable ?? (others.length ? SEVERAL : undefined), first);
}
