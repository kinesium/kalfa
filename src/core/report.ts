// The session report: the one text that puts together what a session has to
// know before its first step. Each Module that is on gives its parts of it
// (`report` in its `module.ts`), and they stand in one order, whatever the order
// of the Modules is. The user sees one line of what it holds.
//
// On a machine that syncs, the Shared home is brought up to date before any
// Module reads it (home-sync.ts). Past the harness's cap the parts give way in
// one order with what the Modules' handlers say (context-fit.ts); a part that
// takes what the others leave, as the index lines of the memory do, is asked last.
import type { EventOf } from '../module.ts';
import { type ContextPart, cutEnd, cutList } from './context-fit.ts';
import type { SyncView } from './home-sync.ts';
import { namesOtherMachines } from './memory/on-machine.ts';
import { twoHomes } from './memory/homes.ts';
import { sessionContext } from './memory/session-layers.ts';
import { thisMachine } from './machine-name.ts';
import type { DispatchContext, HandlerContext, ModuleDefinition } from './modules.ts';
import { type Packs, packsOf } from './rules/news.ts';

export type SessionStart = EventOf<'session.start'>;

/** Where a part stands. The Recap comes first: a harness can show only the start of a long report. */
export const REPORT_PLACES = ['recap', 'agent', 'project', 'sync', 'machine', 'rules', 'memory', 'plans', 'tasks', 'other'] as const;

/** One part of the report: what the agent reads, and a short summary the user sees. */
export interface ReportPart {
	/** `other`, at the end, when left out. */
	at?: (typeof REPORT_PLACES)[number];
	context?: string;
	/** What of `context` can give way to the harness's cap. */
	gives?: readonly ContextPart[];
	summary?: string;
	notice?: string;
}

/** A part that takes what the others leave of the harness's cap, in characters; none where the harness has no cap. */
export interface FillingPart {
	at: NonNullable<ReportPart['at']>;
	fill: (room: number | undefined) => ReportPart;
}

/** What the sync at this session start brought: its state in words, and the Rule packs as they were before it. */
export interface Arrived {
	view: SyncView;
	packs?: Packs;
}

export interface ReportContext<Own = unknown> extends HandlerContext<Own> {
	/** None on a machine that does not sync. */
	arrived?: Arrived;
}

export type ReportOf<Own> = (event: SessionStart, context: ReportContext<Own>) => Promise<readonly (ReportPart | FillingPart)[]> | readonly (ReportPart | FillingPart)[];

/**
 * Characters of the hook's context that the report leaves for what the Modules'
 * handlers say beside it (recall, the missed Cleanups and idle Tasks, the count
 * of the Notes, the meter's Auto mode line). Measured in kalfa on 2026-11-22:
 * 1,987, of which Task recall (5 hits) took 1,547.
 */
const ROOM_FOR_HANDLERS = 2500;

/** Brings the Shared home up to date, before anything of it is read. A session that goes on after a compaction has read it already, so it only hears how the sync stands. */
export async function arrive(event: SessionStart, { project, env, homeSync }: DispatchContext): Promise<Arrived | undefined> {
	const sync = event.subagent ? undefined : await homeSync?.();
	if (!sync) return undefined;
	if (event.source === 'compact') return { view: sync.view() };
	const { layers, place, key, agent } = sessionContext(env, project);
	const packs = packsOf(env, layers);
	const withOperator = !agent?.role || agent.role === 'main';
	return { view: await sync.arrive({ project: place.kind === 'shared' ? key : undefined, withOperator }), packs };
}

/**
 * This machine's name (ADR 0004), where the memory is of more than one machine:
 * it syncs, or a record or a rule names another one. A session elsewhere cannot
 * tell what such a name means.
 */
export function machinePart({ project, env }: Pick<DispatchContext, 'project' | 'env'>): ReportPart[] {
	const name = twoHomes(env) || namesOtherMachines(env, sessionContext(env, project).layers) ? thisMachine(env) : undefined;
	if (!name) return [];
	return [
		{
			at: 'machine',
			context: `This machine is ${name}. A rule or a Memory record that names another machine does not load here; kalfa memory search shows such a record last, with the name. What you write that holds on this machine only gets \`--machine ${name}\` (kalfa memory, kalfa rules).`,
		},
	];
}

const isFilling = (part: ReportPart | FillingPart): part is FillingPart => 'fill' in part;

const placeOfPart = ({ at = 'other' }: Pick<ReportPart, 'at'>): number => REPORT_PLACES.indexOf(at);

const lengthOf = ({ context }: ReportPart): number => (context ? context.length + 2 : 0);

/** The report as the context and the notice of one hook; none when no part says anything. */
export function composeReport(given: readonly (ReportPart | FillingPart)[], cap: number | undefined): Omit<ReportPart, 'at'> | undefined {
	const used = given.reduce((sum, part) => sum + (isFilling(part) ? 0 : lengthOf(part)), 0);
	let room = cap === undefined ? undefined : cap - ROOM_FOR_HANDLERS - used;
	const parts = given
		.map((part): ReportPart => {
			if (!isFilling(part)) return part;
			const filled = part.fill(room);
			if (room !== undefined) room -= lengthOf(filled);
			return { ...filled, at: part.at };
		})
		.sort((a, b) => placeOfPart(a) - placeOfPart(b));
	const context = parts.map((part) => part.context).filter(Boolean).join('\n\n');
	const summary = parts.map((part) => part.summary).filter(Boolean).join(' · ');
	const notice = parts.map((part) => part.notice).filter(Boolean).join('\n');
	if (!context && !summary && !notice) return undefined;
	return { ...(context && { context }), gives: parts.flatMap((part) => part.gives ?? []), ...(summary && { summary: `kalfa: ${summary}` }), ...(notice && { notice }) };
}

/** The Modules that read what more than one machine can have written. */
const reads = ({ name }: ModuleDefinition): boolean => name === 'rules' || name === 'memory';

/** The parts that stand in the report whatever Modules give theirs. */
export const ownParts = (modules: readonly ModuleDefinition[], context: DispatchContext): ReportPart[] => (modules.some(reads) ? machinePart(context) : []);

export const plural = (n: number, word: string): string => `${n} ${word}${n === 1 ? '' : 's'}`;

/** A list that gives way to the harness's cap: its long lines first, then its last lines. */
export const givingList = (kind: ContextPart['kind'], text: string, what: string, show: string): ContextPart => ({ kind, text, what, show, shorten: (room) => cutList(text, room, show) });

/** A text that gives way from its end. */
export const givingEnd = (kind: ContextPart['kind'], text: string, what: string, show: string): ContextPart => ({ kind, text, what, show, shorten: (room) => cutEnd(text, room, show) });
