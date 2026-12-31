// What a command reads from and writes to, so tests run commands in process.
import { once } from 'node:events';
import type { Readable } from 'node:stream';
import { text } from 'node:stream/consumers';

/** What a stream writes to: how many columns a line has, and whether colour shows. */
export interface Screen {
	width: number;
	colour: boolean;
}

/** Whether a command can do its work without the text on stdin. */
export type TextNeed = 'needed' | 'optional';

export interface Io {
	cwd: string;
	env: NodeJS.ProcessEnv;
	/** The text on stdin, to its end. An optional one is empty when its writer neither begins nor closes it soon. */
	stdin(need?: TextNeed): Promise<string>;
	out(text: string): void;
	err(text: string): void;
	/** What stdout writes to; a pipe when not given. */
	screen?: Screen;
	/** When the program started, in milliseconds since the epoch, for a command with a limit; its own start when not given. */
	startedAt?: number;
}

/** A pipe, a file or an agent's shell. */
export const PIPE: Screen = { width: 160, colour: false };

/** A terminal that does not say how wide it is, and the least that a line gets. */
const USUAL_WIDTH = 80;
const LEAST_WIDTH = 40;

/** The screen of a stream: its terminal, or a pipe. */
export function screenOf({ isTTY, columns }: { isTTY?: boolean; columns?: number }, env: NodeJS.ProcessEnv): Screen {
	if (!isTTY) return PIPE;
	return { width: Math.max(LEAST_WIDTH, columns || USUAL_WIDTH), colour: !env.NO_COLOR && env.TERM !== 'dumb' };
}

const TEXT_LIMIT_MS = 5_000;

async function beginsOrEndsWithin(input: Readable, limitMs: number): Promise<boolean> {
	const stop = new AbortController();
	const timer = setTimeout(() => stop.abort(), limitMs);
	try {
		await Promise.race(['readable', 'end'].map((event) => once(input, event, { signal: stop.signal })));
		return true;
	} catch (error) {
		if (stop.signal.aborted) return false;
		throw error;
	} finally {
		clearTimeout(timer);
		stop.abort();
	}
}

/** The text of `input`. A caller that leaves it open and writes nothing holds up no command that can do without. */
export async function textIn(input: Readable & { unref?(): unknown }, need: TextNeed, { limitMs, say }: { limitMs: number; say(line: string): void }): Promise<string> {
	if (need === 'needed' || (await beginsOrEndsWithin(input, limitMs))) return text(input);
	// An open input would keep the program alive after its work.
	input.unref?.();
	say(`kalfa: no text came on stdin in ${limitMs / 1000} seconds, so the command goes on without one; </dev/null says at once that there is none`);
	return '';
}

export const processIo: Io = {
	cwd: process.cwd(),
	env: process.env,
	// An interactive terminal gives no input instead of waiting for it.
	stdin: async (need = 'needed') => (process.stdin.isTTY ? '' : textIn(process.stdin, need, { limitMs: TEXT_LIMIT_MS, say: processIo.err })),
	out: (text) => process.stdout.write(`${text}\n`),
	err: (text) => process.stderr.write(`${text}\n`),
	screen: screenOf(process.stdout, process.env),
	startedAt: performance.timeOrigin,
};
