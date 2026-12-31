// Which commands of a shell line do work on a repository, for the guard of a main
// session (main-guard.ts): git commit, merge, rebase, cherry-pick, revert, am and
// push, and gh pr create and merge. Each comes with the folder it runs in, where
// the line says that for certain, so that a scratch repository stays free.
import { readShell, type ShellCommand, type Word } from '../../src/core/shell/line.ts';
import { placedCommands, programAt, within } from '../../src/core/shell/program.ts';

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

const GIT_PLACE = /^GIT_(?:DIR|WORK_TREE)=/;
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

/** The commands of the shell line `line`, run in the folder `cwd`, that do work on a repository. */
export const shellWork = (line: string, cwd: string, home?: string): ShellWork[] => [...placedCommands(readShell(line, home).commands, cwd, home)].flatMap(({ command, dir }) => workOf(command, dir) ?? []);
