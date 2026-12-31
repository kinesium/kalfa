// What this machine keeps of the errands that it works on, beside what GitHub
// has: where the work is and in which session, and how far each side has read.
// The watcher writes one file for each, and the commands of the errand's agent
// another, so neither waits for the other or writes over it.
import { mkdirSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';
import type { HostSession } from '../../src/core/host-session.ts';
import { machineDataDir } from '../../src/core/machine-paths.ts';
import { writeWhole } from '../../src/core/whole-file.ts';

const heldSchema = z.object({
	number: z.int().positive(),
	title: z.string(),
	url: z.string(),
	/** Who gave it. */
	by: z.string(),
	project: z.string(),
	/** The main checkout of the project, the worktree of the errand, its branch and its Task. */
	main: z.string(),
	dir: z.string(),
	branch: z.string(),
	task: z.string(),
	/** The host's id of the session. */
	session: z.string(),
	/** The last comment that the session was told of. */
	heard: z.number(),
	/** When the session was last given something to do. */
	promptedAt: z.string(),
	/** What the watcher did about a session that stands still since then: it asked for a word, or told the errand's people. */
	stands: z.enum(['asked', 'told']).optional(),
	/** Its people closed it: the worktree goes once the session is gone. */
	ends: z.boolean().optional(),
});
export type Held = z.infer<typeof heldSchema>;

const wordsSchema = z.object({
	/** The last comment that the agent has read. */
	read: z.number().default(0),
	/** When the agent last asked or answered. */
	saidAt: z.string().optional(),
	/** The comment that says how far it is. */
	progress: z.number().optional(),
});
export type Words = z.infer<typeof wordsSchema>;

const errandsDir = (env: NodeJS.ProcessEnv): string => join(machineDataDir(env), 'team', 'errands');

/** The folder of one errand, which also has what its session was started with. */
export const errandDir = (env: NodeJS.ProcessEnv, number: number): string => join(errandsDir(env), String(number));

function read<T>(schema: z.ZodType<T>, path: string): T | undefined {
	try {
		return schema.parse(JSON.parse(readFileSync(path, 'utf8')));
	} catch {
		return undefined;
	}
}

const heldPath = (env: NodeJS.ProcessEnv, number: number) => join(errandDir(env, number), 'held.json');
const wordsPath = (env: NodeJS.ProcessEnv, number: number) => join(errandDir(env, number), 'words.json');

export const readHeld = (env: NodeJS.ProcessEnv, number: number): Held | undefined => read(heldSchema, heldPath(env, number));
export const readWords = (env: NodeJS.ProcessEnv, number: number): Words => read(wordsSchema, wordsPath(env, number)) ?? { read: 0 };

/** The errands that this machine works on, the oldest first. */
export function allHeld(env: NodeJS.ProcessEnv): Held[] {
	let numbers: string[] = [];
	try {
		numbers = readdirSync(errandsDir(env));
	} catch {}
	return numbers.map(Number).filter(Number.isInteger).sort((a, b) => a - b).flatMap((number) => readHeld(env, number) ?? []);
}

const write = (path: string, value: object): void => writeWhole(path, `${JSON.stringify(value, null, 2)}\n`);

export function writeHeld(env: NodeJS.ProcessEnv, held: Held): void {
	mkdirSync(errandDir(env, held.number), { recursive: true });
	write(heldPath(env, held.number), held);
}

export const writeWords = (env: NodeJS.ProcessEnv, number: number, words: Words): void => write(wordsPath(env, number), words);

export const forget = (env: NodeJS.ProcessEnv, number: number): void => rmSync(errandDir(env, number), { recursive: true, force: true });

/** The errand that a session of this machine works on. */
export const errandOfSession = (env: NodeJS.ProcessEnv, session: HostSession | undefined): Held | undefined => (session ? allHeld(env).find((held) => held.session === session.id) : undefined);
