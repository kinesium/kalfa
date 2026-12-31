// What a Module is, read without running anything (ADR 0008): the folder
// `<name>/` in one of the Module folders (module-dirs.ts). Skills
// (`skills/<skill>/SKILL.md`) and rules (`rules/<rule>.md`) are found from the
// folder; `module.yaml` says what the folder cannot: how a person sees the
// Module, the Modules and Capabilities it needs, the events it handles, its
// settings, its command approvals and its pinned third-party skills with their
// Overlays. What it does is in its `module.ts` (registry.ts).
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { basename, join } from 'node:path';
import { parse } from 'yaml';
import { z } from 'zod';
import { CAPABILITIES, type Capability, DUTIES, type Duty } from './capabilities.ts';
import { KalfaError } from './errors.ts';
import { BLOCKING_EVENTS, CORE_EVENTS, type CoreEventName, isCoreEventName } from './events.ts';
import { ROLES } from './session-env.ts';
import { readVersioned, type VersionedFormat } from './versioned-file.ts';

export const MODULE_FILE = 'module.yaml';

const name = z.string().regex(/^[a-z][a-z0-9-]*$/, 'a name is lower-case letters, digits and dashes');
const patterns = z.array(z.string().min(1)).default([]);

export const APPROVAL_KINDS = ['allow', 'ask', 'deny'] as const;
export type ApprovalKind = (typeof APPROVAL_KINDS)[number];
export type Approvals = Record<ApprovalKind, string[]>;

const thirdPartySkill = z.strictObject({
	/** The skill's name where it is installed. */
	name,
	/** A git URL. */
	source: z.string().min(1),
	/** The skill folder inside the source repository. */
	path: z
		.string()
		.min(1)
		.refine((path) => !path.startsWith('/') && !path.split('/').includes('..'), 'the skill path stays inside the source repository'),
	commit: z.string().regex(/^[0-9a-f]{40}$/, 'pin a full 40-character commit'),
	/** A Markdown file in the Module folder that is appended to the skill. */
	overlay: z.string().min(1).optional(),
});

export type ThirdPartySkill = z.infer<typeof thirdPartySkill>;

/** What decides whether an event reaches the Module, and what a failure of its handler does. An event with none of it always does. */
const eventConditions = z
	.strictObject({
		/** A POSIX extended regular expression over the raw payload of the hook: kalfa starts for this Module only where it matches. */
		matches: z.string().min(1).optional(),
		/**
		 * By the role of the session (`KALFA_AGENT_ROLE`), one more `matches` for the sessions that have it. An event with
		 * this alone reaches the Module in no other session, and kalfa does not start for it there.
		 */
		'in-role': z.partialRecord(z.enum(ROLES), z.string().min(1)).optional(),
		/** The context size, in tokens, from which it starts too; with `matches`, either one is enough. */
		'from-tokens': z.int().positive().optional(),
		/** Only after the Module asked for the event (`Answer.wake`), or always while one of these settings of its own is on. */
		'on-wake': z.union([z.literal(true), z.strictObject({ 'or-with': z.array(name).min(1) })]).optional(),
		/** Only once the machine settings have settings of this Module, which its `setup` makes. */
		'once-set-up': z.literal(true).optional(),
		/** `block`: a guard whose handler fails stops the action, instead of letting it pass with a notice. */
		'on-failure': z.literal('block').optional(),
	})
	.nullable();

export type EventConditions = NonNullable<z.infer<typeof eventConditions>>;

const names = z.array(name).default([]);
const oneOf = <T extends string>(record: Readonly<Record<T, string>>) => z.enum(Object.keys(record) as [T, ...T[]]);

const manifestSchema = z.strictObject({
	schema: z.literal(2),
	/** How a person sees it in a list, such as `Tasks and notes`; its name when left out. */
	title: z.string().min(1).max(30).optional(),
	/** What it gives, in one line of at most 80 characters. */
	summary: z.string().min(1).max(80),
	/** More on it, for `kalfa setup modules <name>`. */
	about: z.string().min(1).optional(),
	/** Whether kalfa recommends to turn it on for the whole machine: a machine where nobody chose has those. `hosted`: where a session host runs the sessions. */
	recommended: z.union([z.boolean(), z.literal('hosted')]).default(false),
	/** Why it is recommended or not, for a person who chooses. */
	why: z.string().min(1).max(120).optional(),
	/** What a person needs before it does anything, such as `a private repository`. */
	first: z.string().min(1).max(60).optional(),
	/** The command that sets it up, for one that does nothing before that. */
	setup: z.string().startsWith('kalfa ').optional(),
	/** The Modules it cannot do without: they are turned on with it. */
	requires: names,
	/** The Modules it works with where they are on. */
	uses: names,
	/** The duties it has: where the environment has all of them itself, the Module stays out. */
	does: z.array(oneOf<Duty>(DUTIES)).default([]),
	/** What the Module does on a harness without each Capability; `kalfa setup doctor` lists it. */
	needs: z.array(z.strictObject({ capability: oneOf<Capability>(CAPABILITIES), without: z.string().min(1) })).default([]),
	/** The events its `module.ts` handles. */
	events: z.partialRecord(z.enum(CORE_EVENTS), eventConditions).default({}),
	/** Its settings by name, each as a JSON Schema with a `description` and mostly a `default`. */
	settings: z.record(name, z.looseObject({ description: z.string().min(1) })).default({}),
	/** Shell command patterns; each Adapter writes them in its harness's own form. */
	approvals: z.strictObject({ allow: patterns, ask: patterns, deny: patterns }).default({ allow: [], ask: [], deny: [] }),
	'third-party': z.array(thirdPartySkill).default([]),
});

export type ModuleManifest = z.infer<typeof manifestSchema>;

const SUMMARY_MAX = 80;

/** The first sentence of a text, as a summary. */
function firstSentence(text: string): string {
	const sentence = text.trim().replace(/\s+/g, ' ').split(/(?<=\.)\s/)[0]!.replace(/\.$/, '');
	return sentence.length > SUMMARY_MAX ? `${sentence.slice(0, SUMMARY_MAX - 1).trimEnd()}…` : sentence;
}

/** A manifest from before ADR 0008, which had skills, rules and approvals and no code. Its `kind` says nothing any more. */
function fromFirst({ kind: _, description, summary, advice, commands, ...rest }: Record<string, unknown>): Record<string, unknown> {
	return {
		...rest,
		...(typeof description === 'string' && { summary: summary ?? firstSentence(description), about: description }),
		...(advice as object | undefined),
		...(commands !== undefined && { approvals: commands }),
	};
}

export const moduleManifestFormat: VersionedFormat<ModuleManifest> = { name: MODULE_FILE, current: 2, schema: manifestSchema, older: { 1: fromFirst } };

/** What stays known of a Module that is there and cannot be read. */
export interface Remains {
	/** The events that it guards; what does not say for sure that it guards nothing counts as a guard of the commands. */
	guards: readonly CoreEventName[];
	recommended: ModuleManifest['recommended'];
}

/** A Module that is there and cannot be read. */
export class UnreadableModule extends KalfaError {
	readonly remains: Remains;

	constructor(reason: string, remains: Remains) {
		super(reason);
		this.remains = remains;
	}
}

const NOTHING_KNOWN: Remains = { guards: ['command.before'], recommended: true };

const remainsSchema = z.looseObject({
	schema: z.int().min(1).max(moduleManifestFormat.current),
	recommended: manifestSchema.shape.recommended.catch(true),
	events: z.record(z.string(), z.unknown()).default({}),
});

function remainsIn(path: string): Remains {
	let data: unknown;
	try {
		data = parse(readFileSync(path, 'utf8'));
	} catch {
		return NOTHING_KNOWN;
	}
	const said = remainsSchema.safeParse(data);
	if (!said.success) return NOTHING_KNOWN;
	const guards = Object.entries(said.data.events).flatMap(([name, value]): CoreEventName[] => {
		const event = isCoreEventName(name) ? name : 'command.before';
		const saysBlock = z.looseObject({ 'on-failure': z.literal('block') }).safeParse(value).success;
		const isUnclear = event === 'command.before' && !eventConditions.safeParse(value).success;
		return BLOCKING_EVENTS.has(event) && (saysBlock || isUnclear) ? [event] : [];
	});
	return { guards: [...new Set(guards)], recommended: said.data.recommended };
}

/** The Module `moduleName` of `dirs`, which could not be read for `reason`. */
export function unreadableModule(dirs: readonly string[], moduleName: string, reason: string): UnreadableModule {
	const all = holding(dirs, moduleName).map((root) => remainsIn(join(moduleIn(root, moduleName)!, MODULE_FILE)));
	return new UnreadableModule(reason, { guards: [...new Set(all.flatMap(({ guards }) => guards))], recommended: all.map(({ recommended }) => recommended).find(Boolean) ?? false });
}

export interface Rule {
	name: string;
	/** Globs the rule applies to; `undefined` loads it everywhere. */
	paths?: string[];
	body: string;
}

export interface ModuleSource {
	name: string;
	dir: string;
	manifest: ModuleManifest;
	/** Own skills: name and folder. */
	skills: { name: string; dir: string }[];
	rules: Rule[];
}

/** What the frontmatter of a Module's rule can hold; a rule of a layer's pack can name a machine too (rules/pack.ts). */
export const ruleHeader = z.strictObject({ paths: z.array(z.string().min(1)).min(1).optional() });
const FRONTMATTER = /^---\n([\s\S]*?)\n---\n?/;

/** The frontmatter of a rule file, checked, and the text after it; no header when the file has none. */
export function readRuleFile<Shape extends z.ZodRawShape>(text: string, path: string, schema: z.ZodObject<Shape>): { header?: z.infer<z.ZodObject<Shape>>; body: string } {
	const normal = text.replace(/\r\n/g, '\n');
	const match = FRONTMATTER.exec(normal);
	if (!match) return { body: normal };
	let raw: unknown;
	try {
		raw = parse(match[1]!);
	} catch (error) {
		throw new KalfaError(`${path}: the frontmatter is not valid YAML: ${(error as Error).message}`);
	}
	const header = schema.safeParse(raw ?? {});
	if (!header.success) throw new KalfaError(`${path}: a rule's frontmatter holds only ${Object.keys(schema.shape).map((key) => `\`${key}:\``).join(' and ')}:\n${z.prettifyError(header.error)}`);
	return { header: header.data, body: normal.slice(match[0].length) };
}

export function parseRule(text: string, ruleName: string, path: string): Rule {
	const { header, body } = readRuleFile(text, path, ruleHeader);
	return { name: ruleName, ...(header && { paths: header.paths }), body };
}

const subdirs = (dir: string) => (existsSync(dir) ? readdirSync(dir).filter((entry) => statSync(join(dir, entry)).isDirectory()).sort() : []);
const markdownFiles = (dir: string) => (existsSync(dir) ? readdirSync(dir).filter((entry) => entry.endsWith('.md')).sort() : []);

const isModule = (dir: string): boolean => existsSync(join(dir, MODULE_FILE));

/** The names of the Modules in `dirs`, sorted, each once. A folder holds Modules, or is one itself. */
export function moduleFolders(dirs: readonly string[]): string[] {
	const names = dirs.flatMap((root) => (isModule(root) ? [basename(root)] : subdirs(root).filter((entry) => isModule(join(root, entry)))));
	return [...new Set(names)].sort();
}

/** The folder of the Module `moduleName` in `root`, or `root` when it is that Module; none where it has it not. */
export function moduleIn(root: string, moduleName: string): string | undefined {
	if (isModule(root)) return basename(root) === moduleName ? root : undefined;
	const dir = join(root, moduleName);
	return isModule(dir) ? dir : undefined;
}

/** Those of `dirs` that hold the Module `moduleName`. */
export const holding = (dirs: readonly string[], moduleName: string): string[] => [...new Set(dirs)].filter((root) => moduleIn(root, moduleName) !== undefined);

/** The Module `moduleName` from the one folder in `dirs` that holds it, checked. */
export function loadModuleSource(dirs: readonly string[], moduleName: string): ModuleSource {
	const homes = holding(dirs, moduleName);
	if (homes.length > 1) throw new KalfaError(`Module '${moduleName}' is in more than one Module folder (${homes.join(', ')}); keep one`);
	if (!homes.length) throw new KalfaError(`unknown Module '${moduleName}' (no ${join(moduleName, MODULE_FILE)} in ${dirs.join(', ')})`);
	const dir = moduleIn(homes[0]!, moduleName)!;
	const manifest = readVersioned(join(dir, MODULE_FILE), moduleManifestFormat)!;

	const skills = subdirs(join(dir, 'skills')).map((skill) => ({ name: skill, dir: join(dir, 'skills', skill) }));
	for (const skill of skills) {
		if (!name.safeParse(skill.name).success) throw new KalfaError(`${skill.dir}: a skill folder name is lower-case letters, digits and dashes`);
		if (!existsSync(join(skill.dir, 'SKILL.md'))) throw new KalfaError(`${skill.dir}: a skill folder needs SKILL.md`);
	}
	const names = [...skills.map((s) => s.name), ...manifest['third-party'].map((s) => s.name)];
	const twice = names.find((n, i) => names.indexOf(n) !== i);
	if (twice) throw new KalfaError(`Module ${moduleName}: the skill name '${twice}' is used twice`);
	for (const pin of manifest['third-party']) {
		if (pin.overlay && !existsSync(join(dir, pin.overlay))) throw new KalfaError(`Module ${moduleName}: overlay ${pin.overlay} does not exist`);
	}

	const rules = markdownFiles(join(dir, 'rules')).map((file) => {
		const path = join(dir, 'rules', file);
		return parseRule(readFileSync(path, 'utf8'), file.slice(0, -3), path);
	});
	return { name: moduleName, dir, manifest, skills, rules };
}
