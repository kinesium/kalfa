// The live part of a Task (ADR 0008): where the work stands now, above the
// Sections that say what was done. It has Steps, the decisions that hold for the
// whole Task, the open questions, the key files, and notes. A command replaces
// one of these whole, and all of them together have a limit, since the live part
// loads into every session that works on the Task.
import { cutText } from './cut-text.ts';
import { KalfaError } from './errors.ts';
import { toRecordText } from './record-text.ts';

export interface Step {
	text: string;
	done: boolean;
}

/** The parts of it that are text, by their names as a person writes them. */
export const LIVE_TEXTS = ['Decisions', 'Questions', 'Files', 'Notes'] as const;
export type LiveText = (typeof LIVE_TEXTS)[number];
export const STEPS = 'Steps';
/** Every part, in the order the record and the views have them. */
export const LIVE_PARTS = [STEPS, ...LIVE_TEXTS] as const;
export type LivePart = (typeof LIVE_PARTS)[number];

export interface Live {
	steps: Step[];
	texts: Partial<Record<LiveText, string>>;
}

export const noLive = (): Live => ({ steps: [], texts: {} });

export const isLivePart = (name: string): name is LivePart => (LIVE_PARTS as readonly string[]).includes(name);

/** The most characters of the whole live part, about 2,000 tokens. */
export const LIVE_MAX = 8000;

const STEP = /^\s*(?:[-*]|\d+[.)])\s+(?:\[([ xX])\]\s*)?(.+)$/;

/** Steps as a checklist; a line that is no item goes on with the step above it. */
export function parseSteps(text: string): Step[] {
	const steps: Step[] = [];
	for (const line of text.split('\n').filter((each) => each.trim())) {
		const [, mark, words] = STEP.exec(line) ?? [];
		if (words) steps.push({ text: words.trim(), done: mark !== undefined && mark !== ' ' });
		else if (steps.length) steps.at(-1)!.text += ` ${line.trim()}`;
		else throw new KalfaError(`**${STEPS}:** is a checklist: one "- [ ] <step>" on a line, and "- [x]" for one that is done`);
	}
	return steps;
}

const renderSteps = (steps: readonly Step[]): string => steps.map(({ text, done }) => `- [${done ? 'x' : ' '}] ${text}`).join('\n');

/** The text of a part; empty when it has none. */
export const livePart = ({ steps, texts }: Live, part: LivePart): string => (part === STEPS ? renderSteps(steps) : (texts[part] ?? ''));

/** The live part with `part` replaced by `text`; an empty text clears it. */
export function withPart({ steps, texts }: Live, part: LivePart, text: string): Live {
	if (part === STEPS) return { steps: parseSteps(text), texts };
	const { [part]: _, ...rest } = texts;
	return { steps, texts: text.trim() ? { ...rest, [part]: text.trim() } : rest };
}

export const isEmptyLive = (live: Live | undefined): boolean => !live || LIVE_PARTS.every((part) => !livePart(live, part));

const sizeOf = (live: Live): number => LIVE_PARTS.reduce((sum, part) => sum + livePart(live, part).length, 0);

/** Refuses a live part that would take too much of every session. */
export function checkLive(live: Live): Live {
	const size = sizeOf(live);
	if (size <= LIVE_MAX) return live;
	const largest = [...LIVE_PARTS].sort((a, b) => livePart(live, b).length - livePart(live, a).length)[0]!;
	throw new KalfaError(`the live part of a Task loads into each of its sessions, so it has at most ${LIVE_MAX} characters, and this one has ${size}; shorten ${largest}, or close a Section with what is done`);
}

/** The blocks of a Task Record, each under a heading. */
export const renderLive = (live: Live | undefined): string[] => (live ? LIVE_PARTS.flatMap((part) => (livePart(live, part) ? [`## ${part}\n\n${toRecordText(livePart(live, part))}`] : [])) : []);

export const stepsDone = ({ steps }: Live): string => `${steps.filter(({ done }) => done).length} of ${steps.length} done`;

const HEADINGS: Record<LiveText, string> = { Decisions: 'Decisions that hold', Questions: 'Open questions', Files: 'Key files', Notes: 'Notes' };

/** The live part for a session that works on the Task, each text with at most `max` characters. */
export function liveLines(live: Live | undefined, max = Number.POSITIVE_INFINITY): string[] {
	if (!live) return [];
	const cut = (text: string): string => (text.length > max ? `${cutText(text, max - 2)} …` : text);
	const steps = live.steps.length ? [`${STEPS} (${stepsDone(live)}):\n${cut(renderSteps(live.steps))}`] : [];
	return [...steps, ...LIVE_TEXTS.flatMap((part) => (live.texts[part] ? [`${HEADINGS[part]}:\n${cut(live.texts[part])}`] : []))];
}
