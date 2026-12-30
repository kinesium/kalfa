// The commands that an agent's shell refuses, since they change what the
// user set up or answer for them: the Agents of the registry, the Modules of
// the machine and where these come from, the import, whose Notes come as ready
// as the user left them, whether the machine follows dev builds, and where the
// memory of a repository goes when its origin changes. A session host runs them from its core after the user's yes, which no hook sees.
// It is the Core's, because the Module agents can be off and setup has no
// Module folder. It guards against a mistake, as the planner's refusal does
// (modules/planner/operators-alone.ts): the text is read as it stands.
import type { Handler } from '../core/modules.ts';

/** What can stand between two words of a command line: blanks, quotes, and a line that goes on. */
const GAP = `["'\\\\\\s]+`;
// Without the word kalfa, so a call through the file of the CLI counts too.
const COMMAND = new RegExp(`\\b(?:agents?${GAP}(?:add|change|remove)|modules?${GAP}(?:add|remove|enable|disable)|setup${GAP}(?:enable|disable|import|update${GAP}follow)|memory${GAP}move)\\b`, 'g');

/** For the shim: over the raw payload, where a new line or a tab is a backslash and a letter. */
export const OPERATORS_COMMANDS_FILTER = '(agents?|setup|modules?)([^[:alnum:]]|\\\\[nrt])+(add|change|remove|enable|disable|import)|memory([^[:alnum:]]|\\\\[nrt])+move|update([^[:alnum:]]|\\\\[nrt])+follow';

/** Words that need no shell to be read. What ends them (a quote, a comment, a `;`) ends what is known of the command. */
const PLAIN = /^[\w ./:=@%+,~-]*/;
const WRITES_NOTHING: ReadonlySet<string> = new Set(['--dry-run', '--help', '-h']);

/** Whether the command whose arguments start `rest` writes nothing for sure: a flag that says so stands among its plain words. */
function writesNothing(rest: string): boolean {
	const words = PLAIN.exec(rest)![0].split(/ +/);
	const end = words.indexOf('--');
	return (end < 0 ? words : words.slice(0, end)).some((word) => WRITES_NOTHING.has(word));
}

/** Why an agent may not run the command line; none when it may. */
export function refusedToAgent(command: string): string | undefined {
	const found = [...command.matchAll(COMMAND)].find((match) => !writesNothing(command.slice(match.index + match[0].length)));
	if (!found) return undefined;
	return `kalfa refused: '${found[0].replace(new RegExp(GAP, 'g'), ' ')}' is the user's alone, as is each of kalfa agents add, kalfa agents change, kalfa agents remove, kalfa setup enable, kalfa setup disable, kalfa setup import, kalfa setup modules add, kalfa setup modules remove, kalfa setup update follow and kalfa memory move. Tell the user what to run and why; --dry-run right behind the command shows the change and is free. A text that only names the command goes in a file (Write tool), not on the command line.`;
}

export const refuseOperatorsCommands: Handler = (event) => {
	const block = event.name === 'command.before' ? refusedToAgent(event.command) : undefined;
	return block ? { block } : undefined;
};
