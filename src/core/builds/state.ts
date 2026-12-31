import { mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';
import { machineConfigDir, machineDataDir } from '../machine-paths.ts';
import { tryFileLock } from '../memory/home-lock.ts';
import { sleepSync } from '../sleep.ts';
import { readVersioned, type VersionedFormat } from '../versioned-file.ts';
import { writeWhole } from '../whole-file.ts';
import { commitField } from './folder.ts';
import { RefusedBuild } from './outcome.ts';

export const KINDS = ['dev', 'release'] as const;
export type Kind = (typeof KINDS)[number];

const followsFormat: VersionedFormat<{ schema: 1; follows: Kind }> = { name: 'builds.yaml', current: 1, schema: z.object({ schema: z.literal(1), follows: z.enum(KINDS) }) };

/** Not in the machine settings: a release that does not know a key there refuses them all, and with them every hook. */
const followsPath = (env: NodeJS.ProcessEnv): string => join(machineConfigDir(env), 'builds.yaml');
export const followedKind = (env: NodeJS.ProcessEnv): Kind => readVersioned(followsPath(env), followsFormat)?.follows ?? 'release';
export const followKind = (env: NodeJS.ProcessEnv, kind: Kind): void => writeWhole(followsPath(env), `schema: 1\nfollows: ${kind}\n`);

const fallSchema = z.object({
	commit: commitField,
	branch: z.string().optional(),
	at: z.string(),
	step: z.enum(['build', 'empty-home', 'memory', 'install', 'back']),
	reason: z.string(),
});
const pauseSchema = z.object({
	state: z.enum(['waiting', 'offline', 'blocked']),
	reason: z.string(),
	kind: z.enum(['not-installed', 'program', 'settings', 'other']).optional(),
	'way-out': z.string().optional(),
	since: z.string().optional(),
});
const harnessChangesSchema = z.object({ name: z.string(), changes: z.array(z.string()) });

// Unknown keys pass, so that the build before can read what a newer one wrote.
const stateSchema = z.object({
	schema: z.literal(1),
	newest: commitField.optional(),
	looked: z.string().optional(),
	/** How the last look ended, and for which live build that holds. */
	standing: z.object({ live: z.string(), state: z.enum(['newest', 'held']) }).optional(),
	pause: pauseSchema.optional(),
	fell: fallSchema.optional(),
	fallen: z.array(fallSchema).default([]),
	overran: commitField.optional(),
	/** A switch goes on, or was killed: the harnesses may not have the skills and hooks of the live build yet. */
	switching: z.boolean().optional(),
	installed: z.object({ live: z.string(), harnesses: z.array(harnessChangesSchema) }).optional(),
});

export type BuildsState = z.infer<typeof stateSchema>;
export type Fall = z.infer<typeof fallSchema>;
export type Step = Fall['step'];
export type Pause = z.infer<typeof pauseSchema>;
export type HarnessChanges = z.infer<typeof harnessChangesSchema>;

const MOST_FALLS = 50;
const beside = (env: NodeJS.ProcessEnv, name: string): string => join(machineDataDir(env), name);
const statePath = (env: NodeJS.ProcessEnv): string => beside(env, 'builds.json');

/** A state that cannot be read is an empty one: it costs a trial more, and never the way back. */
export function readBuilds(env: NodeJS.ProcessEnv): BuildsState {
	try {
		return stateSchema.parse(JSON.parse(readFileSync(statePath(env), 'utf8')));
	} catch {
		return { schema: 1, fallen: [] };
	}
}

const CHANGE_WAIT_MS = 60_000;
const RUN_WAIT_MS = 500;
const POLL_MS = 50;

function whileLocked<T>(path: string, waitMs: number, work: () => T): { result: T } | undefined {
	mkdirSync(join(path, '..'), { recursive: true });
	for (const end = Date.now() + waitMs; ; sleepSync(POLL_MS)) {
		const lock = tryFileLock(path);
		if (lock) {
			try {
				return { result: work() };
			} finally {
				lock.release();
			}
		}
		if (Date.now() >= end) return undefined;
	}
}

/** Changes the state, and what lives behind the link, as the only process that does. `keep` writes the state at once, for what the next run has to know when this one is killed. */
export function changeBuilds(env: NodeJS.ProcessEnv, change: (state: BuildsState, keep: () => void) => void): void {
	const done = whileLocked(beside(env, 'builds.lock'), CHANGE_WAIT_MS, () => {
		const state = readBuilds(env);
		const keep = () => writeWhole(statePath(env), `${JSON.stringify({ ...state, fallen: state.fallen.slice(-MOST_FALLS) }, null, 2)}\n`);
		change(state, keep);
		keep();
	});
	if (!done) throw new RefusedBuild('busy', 'another process has been changing the live build for a minute');
}

const runLock = (env: NodeJS.ProcessEnv): string => beside(env, 'builds-run.lock');

/** Runs `work` as the only one that builds; `undefined` while another process does. */
export const asOnlyRun = <T>(env: NodeJS.ProcessEnv, work: () => T): { result: T } | undefined => whileLocked(runLock(env), RUN_WAIT_MS, work);

export const isRunning = (env: NodeJS.ProcessEnv): boolean => whileLocked(runLock(env), 0, () => true) === undefined;
