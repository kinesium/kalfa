// Which program a command of a shell line runs, and in which folder, as far as the
// line says it for certain (line.ts reads the line).
import { existsSync } from 'node:fs';
import { isAbsolute, resolve } from 'node:path';
import type { ShellCommand, Word } from './line.ts';

export const ASSIGNMENT = /^[A-Za-z_]\w*\+?=/;
/** Words that stand before a command and make it run or not. */
const BRANCHES: ReadonlySet<string> = new Set(['if', 'then', 'else', 'elif', 'while', 'until', 'do', 'for', 'select', 'case']);
const LEADS: ReadonlySet<string> = new Set([...BRANCHES, '!', '{', '}', 'fi', 'done', 'esac', 'time']);
/** Programs that run the command after them. With an option of their own the line is not read further. */
export const WRAPPERS: ReadonlySet<string> = new Set(['command', 'exec', 'nohup', 'env', 'sudo']);

/** Where the program of the command stands: behind the words of the shell, assignments and wrappers. */
export function programAt(words: readonly Word[]): number {
	for (let at = 0; ; ) {
		const text = words[at]?.text ?? '';
		if (LEADS.has(text) || WRAPPERS.has(text) || ASSIGNMENT.test(text)) at++;
		else if (text === 'timeout' && !words[at + 1]?.text.startsWith('-')) at += 2;
		else return at;
	}
}

/** The folder that `word` names, seen from `dir`; none where one of the two is not certain. */
export const within = (dir: string | undefined, word: Word | undefined): string | undefined => (word?.sure && (dir !== undefined || isAbsolute(word.text)) ? resolve(dir ?? '/', word.text) : undefined);

const MOVES: ReadonlySet<string> = new Set(['cd', 'pushd', 'popd']);

/**
 * Where the commands after `command` run. A folder that is there is one for the rest of the list; one that
 * the line makes first holds as long as `&&` joins the commands. A move that may not come to pass, and
 * one that cannot be read, leave no folder.
 */
function moved({ words }: ShellCommand, before: ShellCommand | undefined, dir: string | undefined, home: string | undefined, branches: boolean): { next?: string; later?: string } | undefined {
	const [program, ...args] = words.slice(programAt(words));
	if (!program || !MOVES.has(program.text)) return undefined;
	if (program.text !== 'cd' || args.length > 1 || args[0]?.text.startsWith('-') || branches || before?.end === '||') return {};
	const next = args.length ? within(dir, args[0]) : home;
	return { next, ...(before?.end !== '&&' && next !== undefined && existsSync(next) && { later: next }) };
}

/** A command of a line, with the folder it runs in where that is certain. */
export interface PlacedCommand {
	command: ShellCommand;
	dir?: string;
	/** The command whose output it reads through a pipe. */
	from?: ShellCommand;
}

/** Each command that `commands` run when the line starts in the folder `start`, those inside a subshell or a substitution first. */
export function* placedCommands(commands: readonly ShellCommand[], start: string | undefined, home: string | undefined): Generator<PlacedCommand> {
	const branches = commands.some(({ words }) => BRANCHES.has(words[0]?.text ?? ''));
	let [dir, later] = [start, start];
	for (const [at, command] of commands.entries()) {
		for (const inner of command.inner) yield* placedCommands(inner, dir, home);
		const before = commands[at - 1];
		yield { command, ...(dir !== undefined && { dir }), ...(before?.end === '|' && { from: before }) };
		// In a pipe, and in the background, a command has a shell of its own.
		const isApart = before?.end === '|' || command.end === '|' || command.end === '&';
		const move = isApart ? undefined : moved(command, before, dir, home, branches);
		if (move) [dir, later] = [move.next, move.later];
		if (command.end !== '&&') dir = later;
	}
}
