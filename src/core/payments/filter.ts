// The patterns by which the shim knows a call that may be a payment, without
// Node: POSIX extended regular expressions over the JSON text of the event. Each
// call that line.ts and the guard take for a payment matches; one that matches can
// still be none, such as a text that names it.
//
// Each program, host and tool has a pattern of its own, with its plain name as a
// first look: one pattern for all of them took bash 0.1 s for a command of 5 KB.
import { toJavaScript } from '../../contract/pattern.ts';
import type { StopFilter } from '../modules.ts';
import { ADDERS } from './runners.ts';
import type { PaymentCommand, PaymentSteps } from './steps.ts';

/** What stands before a word in that text, where a new line or a tab is a backslash and a letter; and what can stand between two words. */
const EDGE = '([^[:alnum:]]|\\\\[nrt])';
const GAP = `${EDGE}(.*${EDGE})?`;
const END = '[^[:alnum:]]';

const literally = (text: string): string => text.replace(/[.+*?()[\]{}|^$\\]/g, '\\$&');

/** The words of a flag, `--name=value` as two of them. */
const flagWords = (flag: string): string => flag.replace(/^-+/, '').split('=').map(literally).join(GAP);

/** `words` in their order with each of `flags` at any place among them. */
const orders = (words: readonly string[], flags: readonly string[]): string[][] =>
	flags.reduce<string[][]>((lists, flag) => lists.flatMap((list) => Array.from({ length: list.length + 1 }, (_, at) => list.toSpliced(at, 0, flag))), [[...words]]);

function programFilter(program: string, commands: readonly PaymentCommand[]): string {
	const told = commands.flatMap(({ words, flags }) => orders(words.map(literally), flags.map(flagWords)).map((order) => order.join(GAP)));
	const name = literally(program);
	if (told.includes('')) return `${EDGE}${name}${END}`;
	// A word that an expansion or `find` makes, and one that `xargs` adds, can be any word.
	return `${EDGE}${name}(${GAP}(${[...new Set(told)].join('|')})${END}|${END}.*([$\`]|\\{\\}))|${EDGE}(${ADDERS.join('|')})${GAP}${name}${END}`;
}

const each = (names: readonly string[]): string[] => [...new Set(names)];

/** The patterns for the shell commands. */
export const commandFilters = ({ commands, requests }: PaymentSteps): StopFilter[] => [
	...each(commands.map(({ program }) => program)).map((name) => ({ holds: name, matches: programFilter(name, commands.filter(({ program }) => program === name)) })),
	...each(requests.map(({ url }) => url.split('/')[0]!)).map((host) => ({ holds: host, matches: `${EDGE}curl${EDGE}.*${literally(host)}|${literally(host)}.*${EDGE}curl${EDGE}` })),
];

/** The patterns for the tools of MCP servers. */
export const toolFilters = ({ tools }: PaymentSteps): StopFilter[] => each(tools.map(({ tool }) => tool)).map((name) => ({ holds: `__${name}"`, matches: `"mcp__[^"]*__${literally(name)}"` }));

const isStopped = (text: string, { holds, matches }: StopFilter): boolean => text.includes(holds) && new RegExp(toJavaScript(matches), 'u').test(text);

/** Whether the shim would take `text`, a part of a command line, for one that may be a payment. */
export const mayPay = (text: string, steps: PaymentSteps): boolean => commandFilters(steps).some((filter) => isStopped(JSON.stringify(text), filter));
