// `kalfa agents add` / `remove`: an Agent for a repository, written to the
// registry of the home that holds the repository's layer (ADR 0004, 0005), and
// the way back, which takes the entry out and leaves the records and the ended
// threads. `kalfa agents change` opens the repository to autonomous work or
// closes it. All are the user's: an agent's shell is refused them
// (src/modules/operators-commands.ts). They run with the Module off too, since
// the memory layers and the session start read the registry there. A refusal
// names no repository but the one that was asked for: the two registries of a
// machine that syncs do not tell of each other.
import { statSync } from 'node:fs';
import { basename, resolve } from 'node:path';
import { type Agent, AGENT_NAME, agentNamed, ownersOf, readRegistries, registryPath, registryWith, registryWithAutonomous, registryWithout } from '../../src/core/agents.ts';
import { commitHome, isProjectKey, projectKey, shortestKey } from '../../src/core/memory/home.ts';
import { allHomes, homeOfKey, twoHomes, withEveryHomeLocked } from '../../src/core/memory/homes.ts';
import { mainCheckout } from '../../src/core/private-dir.ts';
import { repoRootOf } from '../../src/core/project.ts';
import { CONVERSATION } from '../../src/core/session-env.ts';
import { choiceOf, type Command, parseCommandArgs, UsageError } from '../../src/cli/command.ts';
import type { Io } from '../../src/cli/io.ts';
import { type AgentChangeJson, agentJson } from './json.ts';
import { jsonOption, printJson } from '../../src/cli/json.ts';
import { say } from '../../src/cli/output.ts';
import { orRefusal, Refusal } from '../../src/cli/refusal.ts';
import { isLive, scanThreads } from './threads.ts';

const changeOptions = { ...jsonOption, 'dry-run': { type: 'boolean' } } as const;
const DRY_RUN = ['--dry-run', 'shows the change and writes nothing'] as const;
const OPENNESS = ['open', 'closed'] as const;
type Openness = (typeof OPENNESS)[number];
const NAME_FORM = 'an Agent name starts with a letter and has lower-case letters, digits and dashes';

function isFolder(path: string): boolean {
	try {
		return statSync(path).isDirectory();
	} catch {
		return false;
	}
}

/** Whether `key` names a repository as git's remote does, or as a folder without one: more than the form, since `src/web` has that too. */
const namesRepository = (key: string): boolean => isProjectKey(key) && key.split('/').length >= shortestKey(key.split('/')[0]) && /^(local$|[^/]*\.)/.test(key.split('/')[0]!);

/** The project key of what the user named: a folder in a repository, or the key itself. */
function keyOf(named: string, cwd: string): { key: string; notes: string[] } {
	const folder = resolve(cwd, named);
	if (!isFolder(folder)) {
		const key = named.toLowerCase();
		if (namesRepository(key)) return { key, notes: [] };
		throw new Refusal('no-repository', `'${named}' is no folder on this machine and no project key\nGive the folder of a repository, or a key such as github.com/owner/repo`);
	}
	const root = repoRootOf(folder);
	if (!root) throw new Refusal('no-repository', `${folder} is in no git repository, and an Agent owns one\nMake it one first: git init`);
	const main = mainCheckout(root);
	const key = projectKey(main);
	if (!isProjectKey(key) || !/[a-z0-9]/.test(basename(key))) throw new Refusal('no-key', `${main} gives no project key: it has no origin remote, and its folder name has no letter or digit\nGive it an origin remote, or another folder name`);
	return { key, notes: key.startsWith('local/') ? [`the repository has no origin remote that names it, so its key is its folder name: ${key} no longer fits once it gets a remote or another folder name`] : [] };
}

/** A name from the repository's own, in the form of an Agent's. */
const proposedName = (key: string): string =>
	basename(key)
		.replace(/[^a-z0-9]+/g, '-')
		.replace(/^[^a-z]+|-+$/g, '');

function refuseTaken(agents: readonly Agent[], key: string, name: string): void {
	const [owner] = ownersOf(agents, key);
	if (owner) throw new Refusal('owned', `${key} has an owner already, Agent ${owner.name}; a repository has one`);
	if (agentNamed(agents, name)) throw new Refusal('name-taken', `another Agent has the name ${name}\nGive this one its own: --name <name>`);
}

const isSharedHome = (env: NodeJS.ProcessEnv, home: string): boolean => twoHomes(env)?.shared === home;

function add(named: string, wanted: string | undefined, dryRun: boolean, { env, cwd }: Io): AgentChangeJson {
	const { key, notes } = keyOf(named, cwd);
	const name = wanted ?? proposedName(key);
	if (!AGENT_NAME.test(name)) throw new Refusal('no-name', `${key} gives no name for an Agent: ${NAME_FORM}\nGive one: --name <name>`);
	if (name === CONVERSATION) throw new Refusal('no-name', `${name} is no Agent's name: a request of a conversation has it as its asker\nGive another one: --name <name>`);
	const change = (): AgentChangeJson => {
		const home = homeOfKey(env, key);
		refuseTaken(readRegistries(allHomes(env)), key, name);
		const path = registryPath(home);
		const text = registryWith(home, name, key);
		if (!dryRun) commitHome(home, { write: [{ path, text }] }, `agents add ${name}: ${key}`);
		return { action: 'add', written: !dryRun, agent: agentJson({ name, store: key, systems: [], autonomous: false }), registry: path, shared: isSharedHome(env, home), notes };
	};
	return dryRun ? change() : withEveryHomeLocked(env, change);
}

/** The Agent `name` of the two registries; `what` ends the sentence that says why a name in both is refused. */
function theAgent(env: NodeJS.ProcessEnv, name: string, what: string): Agent {
	const [agent, other] = readRegistries(allHomes(env)).filter((each) => each.name === name);
	if (!agent) throw new Refusal('unknown-agent', `no Agent ${name} in the registry\nAll of them: kalfa agents list`);
	if (other) throw new Refusal('two-agents', `Agent ${name} is in the registries of both homes, so the name does not say which one ${what}\nGive one of the two another name by hand: ${registryPath(agent.home)}, ${registryPath(other.home)}`);
	return agent;
}

function setAutonomous(name: string, wanted: Openness, dryRun: boolean, { env }: Io): AgentChangeJson {
	const change = (): AgentChangeJson => {
		const agent = theAgent(env, name, 'changes');
		const autonomous = wanted === 'open';
		const path = registryPath(agent.home);
		const isDifferent = agent.autonomous !== autonomous;
		const text = registryWithAutonomous(agent.home, name, autonomous);
		if (isDifferent && !dryRun) commitHome(agent.home, { write: [{ path, text }] }, `agents change ${name}: ${wanted} to autonomous work`);
		const notes = isDifferent ? [] : [`its repository was ${wanted} to autonomous work already, so nothing changes`];
		return { action: 'change', written: isDifferent && !dryRun, agent: agentJson({ ...agent, autonomous }), registry: path, shared: isSharedHome(env, agent.home), notes };
	};
	return dryRun ? change() : withEveryHomeLocked(env, change);
}

function remove(name: string, dryRun: boolean, { env }: Io): AgentChangeJson {
	const change = (): AgentChangeJson => {
		const agent = theAgent(env, name, 'goes');
		const { threads, problems } = scanThreads([agent.home]);
		const live = threads.filter((thread) => isLive(thread) && (thread.to === name || thread.from.agent === name)).map(({ id }) => id);
		if (live.length) throw new Refusal('live-threads', `Agent ${name} has live request threads: ${live.join(', ')}\nEnd each one first (kalfa agents request show <id>)`, { threads: live });
		const path = registryPath(agent.home);
		const text = registryWithout(agent.home, name);
		if (!dryRun) commitHome(agent.home, { write: [{ path, text }] }, `agents remove ${name}`);
		const notes = [
			...(agent.systems.length ? [`its live systems have no owner any more: ${agent.systems.join(', ')}`] : []),
			...(problems.length ? [`not every request thread could be read, so one of them can still name it: ${problems.join('; ')}`] : []),
		];
		return { action: 'remove', written: !dryRun, agent: agentJson(agent), registry: path, shared: isSharedHome(env, agent.home), notes };
	};
	return dryRun ? change() : withEveryHomeLocked(env, change);
}

const TEXTS: Record<AgentChangeJson['action'], { verb: [string, string]; what: (change: AgentChangeJson) => string }> = {
	add: { verb: ['Added', 'Would add'], what: ({ agent, registry }) => `Agent ${agent.name} for ${agent.store} to ${registry}` },
	change: { verb: ['Changed', 'Would change'], what: ({ agent, registry }) => `Agent ${agent.name} in ${registry}: its repository is ${agent.autonomous ? 'open' : 'closed'} to autonomous work` },
	remove: { verb: ['Removed', 'Would remove'], what: ({ agent, registry }) => `Agent ${agent.name} from ${registry}; its records and its ended threads stay` },
};

function print(io: Io, change: AgentChangeJson, dryRun: boolean): void {
	const { action, written, notes } = change;
	const { verb, what } = TEXTS[action];
	const isDone = written || dryRun;
	say(io, ...(isDone ? [`${verb[written ? 0 : 1]} ${what(change)}`] : []), ...notes.map((note) => `note: ${note}`), ...(dryRun ? ['dry run: nothing was written'] : []));
}

/** Runs the change and prints its result, or its refusal. */
function answer(io: Io, action: AgentChangeJson['action'], { json, 'dry-run': dryRun = false }: { json?: boolean; 'dry-run'?: boolean }, run: (dryRun: boolean) => AgentChangeJson): number {
	const done = orRefusal(io, action, json, () => run(dryRun));
	if (json) printJson(io, { ...done });
	else print(io, done, dryRun);
	return 0;
}

/** The one Agent that a command line names. */
function oneName(positionals: readonly string[]): string {
	const [name, ...more] = positionals;
	if (!name || more.length) throw new UsageError('give the name of one Agent');
	if (!AGENT_NAME.test(name)) throw new UsageError(NAME_FORM);
	return name;
}

export const addAgent: Command = {
	name: 'add',
	audience: 'person',
	summary: 'Give a repository an Agent',
	usage: '[<folder> | <project key>] [--name <name>] [--dry-run] [--json]',
	about: 'Yours alone: an agent is refused it. Without a folder it is the repository here. A repository without an Agent works as well.',
	options: [['--name', "the Agent's name; without it, the repository's own"], DRY_RUN],
	runsOff: true,
	async run(args, io) {
		const { values, positionals } = parseCommandArgs(args, { ...changeOptions, name: { type: 'string' } }, true);
		const [named = '.', ...more] = positionals;
		if (more.length || !named.trim()) throw new UsageError('give one folder or one project key, or none for the repository here');
		if (values.name !== undefined && !AGENT_NAME.test(values.name)) throw new UsageError(NAME_FORM);
		return answer(io, 'add', values, (dryRun) => add(named, values.name, dryRun, io));
	},
};

export const changeAgent: Command = {
	name: 'change',
	audience: 'person',
	summary: "Open an Agent's repository to autonomous work, or close it",
	usage: '<name> --autonomous open|closed [--dry-run] [--json]',
	about: 'Yours alone: an agent is refused it. A repository is closed until you open it. Only a Note of an open one can get the mode autonomous, and only there does such work start.',
	options: [['--autonomous', 'open: its Notes can be marked as autonomous work, which an agent does without a question to you'], DRY_RUN],
	runsOff: true,
	async run(args, io) {
		const { values, positionals } = parseCommandArgs(args, { ...changeOptions, autonomous: { type: 'string' } }, true);
		const name = oneName(positionals);
		const wanted = choiceOf('autonomous', values.autonomous, OPENNESS);
		if (!wanted) throw new UsageError('give --autonomous open or --autonomous closed');
		return answer(io, 'change', values, (dryRun) => setAutonomous(name, wanted, dryRun, io));
	},
};

export const removeAgent: Command = {
	name: 'remove',
	audience: 'person',
	summary: 'Take an Agent out of the registry',
	usage: '<name> [--dry-run] [--json]',
	about: 'Yours alone: an agent is refused it. Its records and its ended requests stay; one with a live request is refused.',
	options: [DRY_RUN],
	runsOff: true,
	async run(args, io) {
		const { values, positionals } = parseCommandArgs(args, changeOptions, true);
		const name = oneName(positionals);
		return answer(io, 'remove', values, (dryRun) => remove(name, dryRun, io));
	},
};
