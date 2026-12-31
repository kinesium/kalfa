// Which commands of a shell line do work on a repository, for the guard of a main
// session (main-guard.ts): git commit, merge, rebase, cherry-pick, revert, am and
// push, and gh pr create and merge. Each comes with the folder it runs in, where
// the line says that for certain, so that a scratch repository stays free.
import { existsSync } from 'node:fs';
import { isAbsolute, resolve } from 'node:path';
import { type ShellCommand, shellCommands, type Word } from './shell-line.ts';

export interface ShellWork {
	/** The command, such as `git commit`. */
	name: string;
	/** Where git works; none where the line does not say it for certain, and for gh, whose work is on the host. */
	dir?: string;
}

// The shim starts Node for one of these words alone: `in-role` in module.yaml has them too.
const GIT_WORK: ReadonlySet<string> = new Set(['commit', 'merge', 'rebase', 'cherry-pick', 'revert', 'am', 'push']);
/** `gh pr new` is another name of `gh pr create`. */
const GH_WORK: ReadonlySet<string> = new Set(['create', 'new', 'merge']);
const GIT_FOLDERS: ReadonlySet<string> = new Set(['--git-dir', '--work-tree']);
const GIT_VALUES: ReadonlySet<string> = new Set(['-c', '--namespace', '--config-env', '--attr-source', ...GIT_FOLDERS]);
const HELP: ReadonlySet<string> = new Set(['--help', '-h']);
/** With these git only says what it would do. */
const DRY: Readonly<Record<string, readonly string[]>> = { commit: ['--dry-run'], push: ['--dry-run', '-n'] };

const ASSIGNMENT = /^[A-Za-z_]\w*\+?=/;
const GIT_PLACE = /^GIT_(?:DIR|WORK_TREE)=/;
/** Words that stand before a command and make it run or not. */
const BRANCHES: ReadonlySet<string> = new Set(['if', 'then', 'else', 'elif', 'while', 'until', 'do', 'for', 'select', 'case']);
const LEADS: ReadonlySet<string> = new Set([...BRANCHES, '!', '{', '}', 'fi', 'done', 'esac', 'time']);
/** Programs that run the command after them. With an option of their own the line is not read further. */
const WRAPPERS: ReadonlySet<string> = new Set(['command', 'exec', 'nohup', 'env', 'sudo']);

/** Where the program of the command stands: behind the words of the shell, assignments and wrappers. */
function programAt(words: readonly Word[]): number {
	for (let at = 0; ; ) {
		const text = words[at]?.text ?? '';
		if (LEADS.has(text) || WRAPPERS.has(text) || ASSIGNMENT.test(text)) at++;
		else if (text === 'timeout' && !words[at + 1]?.text.startsWith('-')) at += 2;
		else return at;
	}
}

const within = (dir: string | undefined, word: Word | undefined): string | undefined => (word?.sure && (dir !== undefined || isAbsolute(word.text)) ? resolve(dir ?? '/', word.text) : undefined);

/** `placed`: the environment of the command names the repository. */
function gitWork(args: readonly Word[], start: string | undefined, placed: boolean): ShellWork | undefined {
	let dir = start;
	let isElsewhere = placed;
	let at = 0;
	for (; args[at]?.text.startsWith('-'); at++) {
		const { text } = args[at]!;
		if (text === '-C') dir = within(dir, args[++at]);
		else {
			if (GIT_FOLDERS.has(text.split('=')[0]!)) isElsewhere = true;
			if (GIT_VALUES.has(text)) at++;
		}
	}
	const name = args[at];
	if (!name?.sure || !GIT_WORK.has(name.text)) return undefined;
	const onlyReads = args.slice(at + 1).some(({ text }) => HELP.has(text) || DRY[name.text]?.includes(text));
	return onlyReads ? undefined : { name: `git ${name.text}`, ...(dir !== undefined && !isElsewhere && { dir }) };
}

function ghWork(args: readonly Word[]): ShellWork | undefined {
	const names: Word[] = [];
	for (let at = 0; at < args.length && names.length < 2; at++) {
		const word = args[at]!;
		if (word.text === '-R' || word.text === '--repo') at++;
		else if (!word.text.startsWith('-')) names.push(word);
	}
	const [group, name] = names;
	if (!group?.sure || !name?.sure || group.text !== 'pr' || !GH_WORK.has(name.text) || args.some(({ text }) => HELP.has(text))) return undefined;
	return { name: `gh pr ${name.text}` };
}

function workOf({ words }: ShellCommand, dir: string | undefined): ShellWork | undefined {
	const at = programAt(words);
	const [program, ...args] = words.slice(at);
	if (!program?.sure) return undefined;
	const name = program.text.split('/').at(-1);
	if (name === 'gh') return ghWork(args);
	return name === 'git' ? gitWork(args, dir, words.slice(0, at).some(({ text }) => GIT_PLACE.test(text))) : undefined;
}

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

function* workIn(commands: readonly ShellCommand[], start: string | undefined, home: string | undefined): Generator<ShellWork> {
	const branches = commands.some(({ words }) => BRANCHES.has(words[0]?.text ?? ''));
	let [dir, later] = [start, start];
	for (const [at, command] of commands.entries()) {
		for (const inner of command.inner) yield* workIn(inner, dir, home);
		const work = workOf(command, dir);
		if (work) yield work;
		const before = commands[at - 1];
		// In a pipe, and in the background, a command has a shell of its own.
		const isApart = before?.end === '|' || command.end === '|' || command.end === '&';
		const move = isApart ? undefined : moved(command, before, dir, home, branches);
		if (move) [dir, later] = [move.next, move.later];
		if (command.end !== '&&') dir = later;
	}
}

/** The commands of the shell line `line`, run in the folder `cwd`, that do work on a repository. */
export const shellWork = (line: string, cwd: string, home?: string): ShellWork[] => [...workIn(shellCommands(line, home), cwd, home)];
