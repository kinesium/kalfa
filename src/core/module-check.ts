// What is wrong with a Module, for whoever writes one (`kalfa setup modules
// check`) and for kalfa's own tests: that its `module.yaml`, its code, its
// commands and its skills say the same, and what each handler gives back for a
// sample of its event.
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parse } from 'yaml';
import type { ModuleCommand } from '../module.ts';
import { CAPABILITIES, type Capability } from './capabilities.ts';
import { KalfaError } from './errors.ts';
import type { CoreEventName, HandlerResult } from './events.ts';
import type { ModuleSource } from './module-source.ts';
import { type HandlerContext, type ModuleCode, moduleSettings } from './modules.ts';
import { codeOf, definitionOf, loadCode } from './registry.ts';
import { sampleEvent } from './sample-events.ts';
import { DEFAULT_SETTINGS } from './settings.ts';

const said = (error: unknown): string => (error as Error).message;

/** Whether bash, which reads the filters in the hook, takes `pattern` as a regular expression. */
const isPattern = (pattern: string): boolean => spawnSync('bash', ['-c', '[[ "" =~ $PATTERN ]]; [ $? -lt 2 ]'], { env: { PATH: process.env.PATH, PATTERN: pattern } }).status === 0;

/** What its events and its code do not say alike. */
function eventProblems({ manifest }: ModuleSource, { on = {}, report }: ModuleCode): string[] {
	const [named, handled] = [Object.keys(manifest.events), Object.keys(on)];
	return [
		...named.filter((event) => !handled.includes(event) && !(event === 'session.start' && report)).map((event) => `module.yaml names the event ${event}, and module.ts has no handler for it`),
		...handled.filter((event) => !named.includes(event)).map((event) => `module.ts handles ${event}, and module.yaml does not name it under events:, so it never runs`),
		...Object.entries(on).flatMap(([event, handler]) => (typeof handler === 'function' ? [] : [`the handler of ${event} is no function`])),
		...Object.entries(manifest.events).flatMap(([event, conditions]) => (conditions?.matches && !isPattern(conditions.matches) ? [`matches of ${event} is no regular expression that bash reads: ${conditions.matches}`] : [])),
	];
}

const NAME = /^[a-z][a-z0-9-]*$/;
const SUMMARY_MAX = 60;

function commandProblems(commands: readonly Partial<ModuleCommand>[]): string[] {
	return commands.flatMap(({ name = '', audience, summary, usage, run }) => [
		...(NAME.test(name) ? [] : [`a command is called '${name}': a name is lower-case letters, digits and dashes`]),
		...(audience && ['person', 'agent', 'program'].includes(audience) ? [] : [`the command ${name} has no audience: person, agent or program`]),
		...(summary && summary.length <= SUMMARY_MAX ? [] : [`the summary of the command ${name} has ${summary?.length ?? 0} characters; it takes 1 to ${SUMMARY_MAX}`]),
		...(usage === undefined ? [`the command ${name} has no usage`] : []),
		...(typeof run === 'function' ? [] : [`the command ${name} has no run`]),
		...(commands.filter((other) => other.name === name).length > 1 ? [`two commands are called ${name}`] : []),
	]);
}

/** A harness finds a skill by its header: its name is that of its folder, and its description says when to load it. */
function skillProblems({ skills }: ModuleSource): string[] {
	return skills.flatMap(({ name, dir }) => {
		const header = skillHeader(readFileSync(join(dir, 'SKILL.md'), 'utf8'));
		if (!header) return [`the skill ${name}: SKILL.md starts with no header that can be read`];
		return [...(header.name === name ? [] : [`the skill ${name}: its header calls it ${String(header.name)}`]), ...(typeof header.description === 'string' && header.description ? [] : [`the skill ${name}: its header has no description`])];
	});
}

function skillHeader(text: string): { name?: unknown; description?: unknown } | undefined {
	const header = /^---\n([\s\S]*?)\n---/.exec(text)?.[1];
	try {
		const fields: unknown = parse(header ?? '');
		return typeof fields === 'object' && fields !== null ? fields : undefined;
	} catch {
		return undefined;
	}
}

/** The commands of a Module that are a list; kalfa's own can be a branch, which the tests of the tree check. */
async function listedCommands({ commands }: ModuleCode): Promise<readonly Partial<ModuleCommand>[]> {
	const given: unknown = typeof commands === 'function' && commands.length === 0 ? await (commands as () => unknown)() : commands;
	return Array.isArray(given) ? (given as Partial<ModuleCommand>[]) : [];
}

/** What is wrong with the Module; `known` are the Modules it can name. */
export async function moduleProblems(source: ModuleSource, known: ReadonlySet<string>): Promise<string[]> {
	const { name, dir, manifest } = source;
	const strangers = [...manifest.requires, ...manifest.uses].filter((each) => !known.has(each));
	const problems = strangers.map((each) => `it names the Module ${each}, and no Module folder holds it`);
	try {
		moduleSettings(definitionOf(source), { project: undefined, machine: DEFAULT_SETTINGS });
	} catch (error) {
		problems.push(`its settings cannot be read where nobody wrote any: ${said(error)}`);
	}
	problems.push(...skillProblems(source));
	const place = codeOf(name, dir);
	if (!place) return [...problems, ...Object.keys(manifest.events).map((event) => `module.yaml names the event ${event}, and there is no module.ts`)];
	try {
		const code = await loadCode(place);
		return [...problems, ...eventProblems(source, code), ...commandProblems(await listedCommands(code))];
	} catch (error) {
		return [...problems, said(error)];
	}
}

/** What the handler of an event gave back for a sample of it, or why it failed. */
export interface SampleRun {
	event: CoreEventName;
	result?: HandlerResult;
	failed?: string;
}

/** Runs each handler of the Module once, with a sample of its event in the folder `cwd` and the settings that nobody wrote. */
export async function runSamples(source: ModuleSource, cwd: string, env: NodeJS.ProcessEnv): Promise<SampleRun[]> {
	const module = definitionOf(source);
	const runs: SampleRun[] = [];
	for (const event of Object.keys(source.manifest.events) as CoreEventName[]) {
		try {
			const dispatch = { project: { root: cwd, file: undefined }, machine: DEFAULT_SETTINGS, env, capabilities: new Set(Object.keys(CAPABILITIES) as Capability[]) };
			const context: HandlerContext = { ...dispatch, settings: moduleSettings(module, dispatch) };
			runs.push({ event, result: (await module.handlers[event]!(sampleEvent(event, cwd), context)) ?? undefined });
		} catch (error) {
			if (!(error instanceof Error)) throw new KalfaError(String(error));
			runs.push({ event, failed: error.message });
		}
	}
	return runs;
}
