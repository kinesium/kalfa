// The programs that run a command which stands in their own words, as `nice` and
// `ssh` do, and where in those words it stands. The list is closed: a payment
// behind a program that is not on it is not seen, and docs/contract.md says so.
import { asLine, EXPANSION, type ShellCommand, type Word } from '../shell/line.ts';
import { ASSIGNMENT, programAt } from '../shell/program.ts';

interface Runner {
	/** The words behind which the command stands, such as `exec`; without them it stands behind the program. */
	behind?: readonly string[];
	/** How many words that are no options stand before the command. */
	skips?: number;
	/** The options that take a value, where a wrong guess would read the command twice. */
	valued?: RegExp;
	/** The option whose value is a text for a shell. */
	text?: RegExp;
	/** Its words are joined to one text for a shell. */
	joins?: boolean;
	/** Without a command it is a shell. */
	isShell?: boolean;
	/** It adds words to the command. */
	adds?: boolean;
	/** It can run the command more than once. */
	repeats?: boolean;
	/** The command runs on another machine or in a container. */
	isElsewhere?: boolean;
}

const COMMAND_TEXT = /^(?:-[a-zA-Z]*c|--command)$/;

const each = (names: string, runner: Runner): [string, Runner][] => names.split(' ').map((name) => [name, runner]);

const RUNNERS: ReadonlyMap<string, Runner> = new Map([
	...each('command exec builtin nohup env sudo doas time gtime nice gnice ionice caffeinate setsid stdbuf gstdbuf arch unbuffer chronic systemd-run systemd-inhibit', {}),
	...each('timeout gtimeout taskset chrt', { skips: 1 }),
	...each('flock script', { skips: 1, text: COMMAND_TEXT }),
	...each('su', { behind: [], text: COMMAND_TEXT }),
	...each('eval', { joins: true }),
	...each('watch gwatch', { joins: true, repeats: true }),
	...each('parallel', { joins: true, repeats: true, adds: true }),
	...each('xargs gxargs', { repeats: true, adds: true }),
	...each('find gfind', { behind: ['-exec', '-execdir', '-ok', '-okdir'], repeats: true }),
	...each('fd', { behind: ['-x', '--exec', '-X', '--exec-batch'], repeats: true }),
	...each('ssh', { skips: 1, valued: /^-[^\WBbcDEeFIiJLlmOoPpQRSWw]*[BbcDEeFIiJLlmOoPpQRSWw]$/, joins: true, isShell: true, isElsewhere: true }),
	...each('docker podman kubectl', { behind: ['exec', 'run'], skips: 1, isElsewhere: true }),
	...each('kluster', { behind: ['exec'] }),
	...each('op', { behind: ['run'] }),
	...each('doppler infisical', { behind: ['run'], text: /^--command$/ }),
	...each('direnv aws-vault chamber', { behind: ['exec'], skips: 1 }),
	...each('mise', { behind: ['exec', 'x'], text: COMMAND_TEXT }),
	...each('npx bunx', { text: /^(?:-c|--call)$/ }),
	...each('npm pnpm yarn bun', { behind: ['exec', 'x'], text: /^(?:-c|--call)$/ }),
	...each('nix', { behind: ['-c', '--command'] }),
	...each('nix-shell', { behind: [], text: /^--(?:run|command)$/ }),
]);

/** The runners after which any word can stand that the line does not show. */
export const ADDERS: readonly string[] = [...RUNNERS].flatMap(([name, { adds }]) => (adds ? [name] : []));

const SHELLS: ReadonlySet<string> = new Set(['sh', 'bash', 'zsh', 'dash']);

export const isOption = ({ text }: Word): boolean => text.startsWith('-');
export const nameOf = ({ text }: Word): string => text.split('/').at(-1)!;

/** Where a command can begin from `from` on. Of most options it is not known whether they take a value, so both are tried, and a word that an expansion makes can be nothing. */
function startsFrom(words: readonly Word[], from: number, { skips = 0, valued }: Runner): Set<number> {
	const starts = new Set<number>();
	const visit = (at: number, left: number, hasOptions: boolean): void => {
		const word = words[at];
		if (!word) return;
		if (hasOptions && word.text === '--') visit(at + 1, left, false);
		else if (hasOptions && isOption(word)) {
			const takes = valued?.test(word.text);
			const next = words[at + 1];
			if (!takes) visit(at + 1, left, true);
			if (takes ?? (next && !isOption(next))) visit(at + 2, left, true);
		} else {
			if (!word.text) visit(at + 1, left, hasOptions);
			if (left) visit(at + 1, left - 1, hasOptions);
			else starts.add(at);
		}
	};
	visit(from, skips, true);
	return starts;
}

/** Where the command can begin that `runner`, the first of `words`, runs. */
function startsBehind(words: readonly Word[], runner: Runner): number[] {
	const { behind } = runner;
	if (!behind) return [...startsFrom(words, 1, runner)];
	const found = words.flatMap(({ text }, at) => (at > 0 && behind.includes(text) ? [at + 1] : []));
	const separator = words.findIndex(({ text }, at) => at >= (found[0] ?? words.length) && text === '--');
	return [...new Set([...found.flatMap((from) => [...startsFrom(words, from, runner)]), ...(separator < 0 ? [] : [separator + 1])])];
}

/** What a shell runs: the text after `-c`, or its input where it has no script. */
function shellText(args: readonly Word[], input: Word | undefined): Word | undefined {
	let at = 0;
	for (; /^[-+]/.test(args[at]?.text ?? ''); at++) {
		const { text } = args[at]!;
		if (/^-[a-zA-Z]*c[a-zA-Z]*$/.test(text)) return args[at + 1];
		if (/^-[a-zA-Z]*s[a-zA-Z]*$/.test(text)) return input;
		if (/^[-+][oO]$/.test(text)) at++;
	}
	return args[at]?.text ? undefined : input;
}

/** The value of the first option that `option` names. */
function valueOf(words: readonly Word[], option: RegExp): Word | undefined {
	for (const [at, word] of words.entries()) {
		const [name = '', value] = asLine(word).split(/=(.*)/s);
		if (option.test(name)) return value === undefined ? words[at + 1] : { text: value, sure: word.sure };
	}
	return undefined;
}

/** `command` as a program gives it that repeats it, with `before` as its own words: with other text at each mark, and with more words at the end where it adds some. */
function filled(command: readonly Word[], before: readonly Word[], adds: boolean): readonly Word[] {
	const marks = before.flatMap(({ text }, at) => {
		const mark = /^(?:-\w*?[IJ]|--replace=)(.*)$/s.exec(text)?.[1];
		return mark === undefined ? [] : mark || before[at + 1]?.text || [];
	});
	const shown = command.map((word) => {
		const line = asLine(word);
		const text = marks.reduce((filling, mark) => filling.split(mark).join(EXPANSION), line.replace(/(?<!\$)\{[^{}\s]*\}/g, () => EXPANSION));
		return text === line ? word : { text, sure: false };
	});
	return adds && !marks.length ? [...shown, { text: '', sure: false, template: EXPANSION }] : shown;
}

/** The texts for a shell that the first of `words` runs, one for each way to read its options. */
function textsOf(words: readonly Word[], input: Word | undefined): Word[] {
	const name = nameOf(words[0]!);
	if (SHELLS.has(name)) return [shellText(words.slice(1), input)].filter((text) => text !== undefined);
	const runner = RUNNERS.get(name);
	const value = runner?.text && valueOf(words, runner.text);
	if (value) return [value];
	if (!runner?.joins) return [];
	const starts = startsBehind(words, runner);
	if (runner.isShell && !starts.length && input) return [input];
	return starts.map((start) => {
		const command = words.slice(start);
		const given = runner.repeats ? filled(command, words.slice(0, start), runner.adds === true) : command;
		return { text: given.map(asLine).join(' '), sure: given.every(({ sure }) => sure) };
	});
}

/** Each place in `words` where a program can stand that runs, in their order. */
function programPlaces(words: readonly Word[]): number[] {
	const [places, seen] = [new Set<number>(), new Set<number>()];
	const visit = (from: number): void => {
		if (seen.has(from)) return;
		seen.add(from);
		const at = from + programAt(words.slice(from));
		for (const start of startsFrom(words, at, {})) {
			if (start !== at) visit(start);
			else {
				places.add(at);
				const command = words.slice(at);
				const runner = RUNNERS.get(nameOf(command[0]!));
				if (runner && !runner.joins) for (const behind of startsBehind(command, runner)) visit(at + behind);
			}
		}
	};
	visit(0);
	return [...places].sort((a, b) => a - b);
}

/** One thing that a command of a line runs. */
export interface Run {
	/** A program with its arguments, or a text for a shell. */
	what: { words: readonly Word[] } | { text: Word };
	/** The program hands a command on, so its own words count only where that one is no payment. */
	handsOn: boolean;
	/** An expansion makes a part of what stands around it. */
	isHidden: boolean;
	isRepeated: boolean;
	isElsewhere: boolean;
}

/** All that `words` run, where `input` is the text that they read. */
export function* runsOf(words: readonly Word[], input: Word | undefined): Generator<Run> {
	const places = programPlaces(words);
	for (const at of places) {
		if (!words[at]!.sure) continue;
		const own = RUNNERS.get(nameOf(words[at]!));
		const around = places.filter((place) => place < at).flatMap((place) => RUNNERS.get(nameOf(words[place]!)) ?? []);
		const isRepeated = around.some(({ repeats }) => repeats);
		const isElsewhere = around.some((runner) => runner.isElsewhere);
		const command = isRepeated ? filled(words.slice(at), words.slice(0, at), around.some(({ adds }) => adds)) : words.slice(at);
		const isHidden = words.slice(0, at).some(({ text, sure }) => !sure && !ASSIGNMENT.test(text));
		const texts = textsOf(command, input);
		for (const text of texts)
			yield { what: { text }, handsOn: false, isHidden: isHidden || command.some(({ sure }) => !sure), isRepeated: isRepeated || own?.repeats === true, isElsewhere: isElsewhere || own?.isElsewhere === true };
		yield { what: { words: command }, handsOn: texts.length > 0 || (own !== undefined && startsBehind(command, own).length > 0), isHidden, isRepeated, isElsewhere };
	}
}

/** What the command before a pipe writes, where the line shows it: the words of `echo` and `printf`, and the heredoc of `cat`. */
export function writtenBy({ words, input }: ShellCommand): Word | undefined {
	const [program, ...args] = words.slice(programAt(words));
	if (!program?.sure) return undefined;
	const name = nameOf(program);
	if (name === 'cat') return args.every(isOption) ? input : undefined;
	if (name !== 'echo' && name !== 'printf') return undefined;
	const text = args.map(asLine).join(name === 'echo' ? ' ' : '\n');
	return { text: text.replace(/\\n/g, '\n').replace(/\\t/g, '\t'), sure: args.every(({ sure }) => sure) };
}
