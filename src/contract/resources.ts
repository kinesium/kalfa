// The resources of the contract: what a harness loads and sets for a session in
// a folder, instead of files that an Adapter writes for it. It is the state of
// the Modules that are on there, so a harness asks again with each session.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { planApprovals } from '../core/approvals.ts';
import type { CoreEventName } from '../core/events.ts';
import { KalfaError } from '../core/errors.ts';
import { stopFilters } from '../core/fast-path.ts';
import { hostSessionOf } from '../core/host-session.ts';
import { readInstallState } from '../core/install.ts';
import { activeModules } from '../core/listed-modules.ts';
import { sessionContext } from '../core/memory/session-layers.ts';
import { holdsHere } from '../core/memory/on-machine.ts';
import { skillFolders } from '../core/module-skills.ts';
import { type Approvals, loadModuleSource, type ModuleSource } from '../core/module-source.ts';
import { CORE_MODULE, type DispatchContext, handlesEvent, isForOtherRoles, isForStopsAlone, isWakeOnly, type ModuleDefinition } from '../core/modules.ts';
import { loadProject } from '../core/project.ts';
import type { Registry } from '../core/registry.ts';
import { packSkillDir, parseSkill, scanPack, SKILL_FILE } from '../core/rules/pack.ts';
import { HARNESS_ENV, HARNESS_SESSION_ENV, type Role, ROLE_ENV } from '../core/session-env.ts';
import { loadSettings, settingsPath } from '../core/settings.ts';
import { typedMark } from '../core/typed-prompt.ts';
import { HARNESS_EVENTS, type HarnessSaid, PROTOCOL, readQuestion, type ResourceQuestion } from './documents.ts';
import { rememberHarness, RESOURCES } from './known-harness.ts';
import { toJavaScript } from './pattern.ts';

/** When to raise an event: always without a condition; with both, when either one holds. */
export interface EventCondition {
	/** A regular expression of JavaScript with the flag `u`, over the JSON text of the event's document. */
	matches?: string;
	/** The size of the context, in tokens, from which it is raised too. */
	fromTokens?: number;
	/** As `matches`: an event that it matches, and that kalfa gives no answer to, is refused by the harness itself. */
	refuse?: string;
}

export interface SkillResource {
	name: string;
	/** What its header says: when to load it. */
	description: string;
	/** Its folder, with SKILL.md in it. */
	dir: string;
	/** The Module it is from; none for a rule of the user that is a skill. */
	module?: string;
}

/** A rule of a Module that applies to some files; every other rule is in the context of a session start. */
export interface RuleResource {
	name: string;
	module: string;
	/** Globs, relative to the folder of the session. */
	paths: string[];
	file: string;
}

export interface ResourcesAnswer {
	protocol: number;
	/** The Modules that are on here. */
	modules: { name: string; title: string }[];
	/** The events to raise here; one that is not in it needs no call. */
	events: Partial<Record<CoreEventName, EventCondition>>;
	skills: SkillResource[];
	rules: RuleResource[];
	/** Patterns of shell commands, where `*` is any text: those that need no question, that ask the user first, and that are refused. */
	commands: Approvals;
	/** The environment of the agent's commands. */
	env: Record<string, string>;
	/** The files that change this answer. */
	watch: string[];
	/** For the user. */
	notice: string[];
}

function skillIn(dir: string, name: string, module: string): SkillResource {
	const path = join(dir, SKILL_FILE);
	const { description = '' } = parseSkill(readFileSync(path, 'utf8'), path, name);
	return { name, description: description.replace(/\s+/g, ' '), dir, module };
}

/** When the handlers of `modules` need the event in this session, by its role too; none when no handler does. */
function conditionOf(name: CoreEventName, modules: readonly ModuleDefinition[], context: DispatchContext): EventCondition | undefined {
	const role = context.env[ROLE_ENV] as Role;
	const refuse = stopFilters(name, modules, context).map(({ matches }) => `(?:${toJavaScript(matches)})`).join('|');
	const handling = modules.filter((module) => handlesEvent(module, name, context) && !isWakeOnly(module, name, context) && !isForOtherRoles(module, name, role) && !isForStopsAlone(module, name));
	if (!handling.length && !refuse) return undefined;
	const conditions = handling.map((module) => ({ filters: [module.filters?.[name], module.roleFilters?.[name]?.[role]].filter((filter) => filter !== undefined), size: module.minContext?.[name] }));
	if (conditions.some(({ filters, size }) => !filters.length && size === undefined)) return { ...(refuse && { refuse }) };
	const matches = [...conditions.flatMap(({ filters }) => filters.map((filter) => `(?:${toJavaScript(filter)})`)), ...(refuse ? [refuse] : [])];
	const tokens = conditions.flatMap(({ size }) => size ?? []);
	return { ...(matches.length && { matches: matches.join('|') }), ...(tokens.length && { fromTokens: Math.min(...tokens) }), ...(refuse && { refuse }) };
}

function eventsOf(modules: readonly ModuleDefinition[], context: DispatchContext): ResourcesAnswer['events'] {
	const conditions = HARNESS_EVENTS.flatMap((name) => {
		const condition = name === 'session.start' ? {} : conditionOf(name, modules, context);
		return condition ? [[name, condition] as const] : [];
	});
	const events: ResourcesAnswer['events'] = Object.fromEntries(conditions);
	// A result of another session can wait for this one, and the sync has to know where the user types: both are told with a prompt.
	if (hostSessionOf(context.env) || existsSync(typedMark(context.env))) events['prompt.submit'] = {};
	return events;
}

/** The rules of the user and of the project that load as skills. */
function ruleSkills(context: DispatchContext): SkillResource[] {
	if (!context.capabilities.has('skills')) return [];
	const holds = holdsHere(context.env);
	return sessionContext(context.env, context.project).layers.flatMap((layer) =>
		scanPack(layer).rules.filter((rule) => rule.form === 'skill' && holds(rule)).map((rule) => ({ name: rule.id, description: rule.description!, dir: packSkillDir(layer, rule.id) })),
	);
}

/** The variables of the Modules' machine steps, and those by which a command of the agent knows its session. */
async function envOf(sources: readonly ModuleSource[], registry: Registry, { harness, sessionId }: ResourceQuestion, env: NodeJS.ProcessEnv): Promise<Record<string, string>> {
	const steps = await Promise.all(sources.map(async (source) => (await registry.get(source.name)!.code!()).machine?.agentEnv?.({ env, moduleDir: source.dir, dryRun: true }) ?? {}));
	return Object.assign({ [HARNESS_ENV]: harness.name, ...(sessionId && { [HARNESS_SESSION_ENV]: sessionId }) }, ...steps) as Record<string, string>;
}

/** What has to run before the Modules here work for the harness. */
async function setupNotices(names: readonly string[], registry: Registry, { name }: HarnessSaid, env: NodeJS.ProcessEnv): Promise<string[]> {
	const { harnesses, steps } = readInstallState(env);
	const waiting: string[] = [];
	for (const each of names) if ((await registry.get(each)!.code!()).machine && !steps.includes(each)) waiting.push(each);
	if (harnesses[name] && !waiting.length) return [];
	return [`kalfa: ${waiting.length ? `${waiting.join(', ')} ${waiting.length > 1 ? 'are' : 'is'} not set up on this machine` : `kalfa is not installed for ${name}`}; run kalfa setup install --harness ${name}`];
}

/** Answers the question in the document `text`. */
export async function answerResources(text: string, env: NodeJS.ProcessEnv, registry: Registry, moduleDirs: readonly string[]): Promise<ResourcesAnswer> {
	const question = readQuestion(text);
	const { harness, cwd } = question;
	rememberHarness(env, harness, RESOURCES);
	const project = loadProject(cwd);
	const machine = loadSettings(env);
	const context: DispatchContext = { project, machine, env, capabilities: harness.can, duties: harness.does };
	const { modules, unknown, problems, guards } = activeModules(registry, context);
	const sources = modules.map(({ name }) => loadModuleSource(moduleDirs, name));
	const notice = [...problems.map((problem) => `kalfa: ${problem}`), ...(unknown.length ? [`kalfa: no Module folder holds ${unknown.join(', ')}`] : [])];

	const skills: SkillResource[] = [];
	for (const source of harness.can.has('skills') ? sources : []) {
		try {
			skills.push(...skillFolders(source, env).map(({ name, dir }) => skillIn(dir, name, source.name)));
		} catch (error) {
			if (!(error instanceof KalfaError)) throw error;
			notice.push(`kalfa: the skills of ${source.name} are left out: ${error.message}`);
		}
	}
	const rulesOn = modules.some(({ name }) => name === 'rules');
	return {
		protocol: PROTOCOL,
		modules: sources.map(({ name, manifest }) => ({ name, title: manifest.title ?? name })),
		events: eventsOf([...(registry.has(CORE_MODULE) ? [registry.get(CORE_MODULE)!] : []), ...modules, ...guards], context),
		skills: [...skills, ...(rulesOn ? ruleSkills(context) : [])],
		rules: sources.flatMap(({ name: module, dir, rules }) => rules.flatMap(({ name, paths }) => (paths ? [{ name, module, paths, file: join(dir, 'rules', `${name}.md`) }] : []))),
		commands: planApprovals(sources, { entry: (pattern) => pattern }),
		env: await envOf(sources, registry, question, env),
		watch: [settingsPath(env), ...(project?.file ? [join(project.root, 'kalfa.yaml')] : [])],
		notice: [...notice, ...(await setupNotices(sources.map(({ name }) => name), registry, harness, env))],
	};
}
