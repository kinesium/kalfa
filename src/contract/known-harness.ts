// What a harness that speaks the contract said of itself, and which events came
// from it: one file for each harness in the cache. A command that its agent runs
// has to know what the harness can (`current-harness.ts`), and `kalfa setup check`
// shows it to whoever writes the harness. It is written only when something in it
// is new, or on another day.
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';
import { type Capability, type Duty, isCapability, isDuty } from '../core/capabilities.ts';
import type { CoreEventName } from '../core/events.ts';
import { machineCacheDir } from '../core/machine-paths.ts';
import { HARNESS_NAME, type HarnessSaid } from './documents.ts';

const knownSchema = z.object({
	can: z.array(z.string()),
	does: z.array(z.string()),
	cap: z.number().optional(),
	/** Words of it that this kalfa did not know. */
	unknown: z.array(z.string()),
	/** The last day of each event, and of the question for the resources. */
	came: z.record(z.string(), z.string()),
	/** The last question that kalfa refused, and why. */
	refused: z.object({ at: z.string(), why: z.string() }).optional(),
});

type Stored = z.infer<typeof knownSchema>;

/** A harness that asked kalfa something on this machine. */
export interface KnownHarness extends Omit<HarnessSaid, 'name'> {
	came: Readonly<Record<string, string>>;
	refused?: { at: string; why: string };
}

/** What a harness asks besides the events. */
export const RESOURCES = 'resources';

const fileOf = (env: NodeJS.ProcessEnv, name: string): string => join(machineCacheDir(env), 'harnesses', `${name}.json`);

function stored(env: NodeJS.ProcessEnv, name: string): Stored | undefined {
	try {
		return knownSchema.parse(JSON.parse(readFileSync(fileOf(env, name), 'utf8')));
	} catch {
		// None yet, or one of another kalfa: the next question writes it again.
		return undefined;
	}
}

function store(env: NodeJS.ProcessEnv, name: string, known: Stored): void {
	mkdirSync(join(machineCacheDir(env), 'harnesses'), { recursive: true });
	writeFileSync(fileOf(env, name), `${JSON.stringify(known, null, 2)}\n`);
}

const today = (): string => new Date().toISOString().slice(0, 10);

/** Keeps what the harness says of itself with this question. */
export function rememberHarness(env: NodeJS.ProcessEnv, { name, can, does, cap, unknown }: HarnessSaid, asked: CoreEventName | typeof RESOURCES): void {
	const before = stored(env, name);
	const now: Stored = { can: [...can].sort(), does: [...does].sort(), ...(cap && { cap }), unknown, came: { ...before?.came, [asked]: today() }, ...(before?.refused && { refused: before.refused }) };
	if (JSON.stringify(now) !== JSON.stringify(before)) store(env, name, now);
}

/** Keeps why kalfa refused a question, when the question says whose it is. */
export function rememberRefusal(env: NodeJS.ProcessEnv, question: string, why: string): void {
	let name: unknown;
	try {
		name = (JSON.parse(question) as { harness?: unknown } | null)?.harness;
	} catch {
		return;
	}
	if (typeof name !== 'string' || !HARNESS_NAME.test(name)) return;
	const before = stored(env, name) ?? { can: [], does: [], unknown: [], came: {} };
	store(env, name, { ...before, refused: { at: new Date().toISOString(), why } });
}

/** The names of the harnesses that asked kalfa something here. */
export function knownHarnesses(env: NodeJS.ProcessEnv): string[] {
	const dir = join(machineCacheDir(env), 'harnesses');
	return existsSync(dir) ? readdirSync(dir).filter((file) => file.endsWith('.json')).map((file) => file.slice(0, -'.json'.length)).sort() : [];
}

/** What is known of the harness `name` here; none when it never asked anything. */
export function knownHarness(env: NodeJS.ProcessEnv, name: string): KnownHarness | undefined {
	const known = HARNESS_NAME.test(name) ? stored(env, name) : undefined;
	return known && { ...known, can: new Set<Capability>(known.can.filter(isCapability)), does: new Set<Duty>(known.does.filter(isDuty)) };
}
