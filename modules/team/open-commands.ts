// The commands by which a machine joins a team and works for it (ADR 0010). All
// are the user's: an agent's shell is refused them (handlers.ts), so none can
// open the machine it runs on. The terms stay while the machine is closed, so
// opening it for the next holiday is one word.
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, join, resolve } from 'node:path';
import { type Command, parseCommandArgs, UsageError } from '../../src/cli/command.ts';
import type { Io } from '../../src/cli/io.ts';
import { type Fact, plural, printDetail, say } from '../../src/cli/output.ts';
import { KalfaError } from '../../src/core/errors.ts';
import { allFolders } from '../../src/core/known-folders.ts';
import { machineName } from '../../src/core/machine-name.ts';
import { turnOff, turnOn } from '../../src/core/module-switch.ts';
import { programsOnPath } from '../../src/core/path-lookup.ts';
import type { Registry } from '../../src/core/registry.ts';
import { HOST_ENV } from '../../src/core/session-env.ts';
import { editSettings } from '../../src/core/settings-edit.ts';
import type { GitHubOf } from './github.ts';
import { allHeld } from './held.ts';
import { hideMachine, makeLabels } from './machines.ts';
import { endService, startService } from './service.ts';
import { requireTeam, setTeam, TEAM_MODULE, type TeamSettings, type Terms, writeTeam } from './settings.ts';
import { whyNoWalls } from './walls.ts';
import { projectsHere } from './watch.ts';

export interface OpenDeps {
	registry: Registry;
	gitHubOf: GitHubOf;
	/** Puts the watcher there as a service, and takes it away. */
	service: { start: typeof startService; end: typeof endService };
	whyNoWalls: typeof whyNoWalls;
}

export const openDeps = (registry: Registry, gitHubOf: GitHubOf): OpenDeps => ({ registry, gitHubOf, service: { start: startService, end: endService }, whyNoWalls });

/** Folders of a home that are nobody else's, where they are there. */
const PRIVATE = ['Desktop', 'Documents', 'Downloads', 'Movies', 'Music', 'Pictures', 'Videos'];
const HOSTS = ['casterm', 'booster'];
const HARNESSES = ['castro', 'claude'];

const WHOSE_LOGIN = [
	"Say what their agents run on, with --login. An agent on your own login spends your account on somebody else's work, and not every provider allows that:",
	'Anthropic\'s terms for a Claude subscription say "You also may not make your Account available to anyone else" (https://www.anthropic.com/legal/consumer-terms). An API key, or an account of theirs, is another matter.',
	'  --login CASTRO_ACCOUNTS=<name>       an account of Castro\'s, by its name',
	'  --login CLAUDE_CONFIG_DIR=<folder>   another login of Claude Code\'s',
	'  --login own                          your own, where its terms allow that',
].join('\n');

const homeOf = (env: NodeJS.ProcessEnv): string => env.HOME || homedir();
const short = (path: string, env: NodeJS.ProcessEnv): string => (path.startsWith(`${homeOf(env)}/`) ? `~${path.slice(homeOf(env).length)}` : path);

/** `NAME=value`, as the options --login and --env take it. */
function variable(option: string, given: string): [string, string] {
	const [, name, value] = /^([A-Za-z_]\w*)=(.*)$/s.exec(given) ?? [];
	if (!name || value === undefined) throw new UsageError(`--${option} takes NAME=value, not '${given}'`);
	return [name, value];
}

/** The program of the session host: the one of this session, else the one that is on PATH. */
const hostHere = (env: NodeJS.ProcessEnv): string | undefined => env[HOST_ENV] ?? HOSTS.flatMap((name) => programsOnPath(env, name)).at(0);

function join_({ registry, gitHubOf }: OpenDeps): Command {
	return {
		name: 'join',
		audience: 'person',
		summary: 'Join a team by the private repository that it shares',
		usage: '<owner/repository> [--make]',
		about: 'The errands of the team are issues there. It turns the Module on and opens nothing.',
		options: [['--make', 'makes the repository on GitHub, private, where there is none']],
		runsOff: true,
		async run(args, io) {
			const { values, positionals } = parseCommandArgs(args, { make: { type: 'boolean' } }, true);
			const [repository] = positionals;
			if (!repository || positionals.length > 1 || !/^[\w.-]+\/[\w.-]+$/.test(repository)) throw new UsageError('give the repository as owner/name');
			const github = gitHubOf(io.cwd, io.env);
			const me = await github.me();
			const [owner, name] = repository.split('/') as [string, string];
			let found: { private: boolean } | undefined;
			try {
				found = await github.get<{ private: boolean }>(`/repos/${repository}`);
			} catch (error) {
				if (!/: 404\b/.test((error as Error).message)) throw error;
			}
			if (!found && !values.make) throw new KalfaError(`${me} sees no repository ${repository} on GitHub; --make makes it, private`);
			if (!found) {
				const path = owner.toLowerCase() === me.toLowerCase() ? '/user/repos' : `/orgs/${owner}/repos`;
				found = await github.send<{ private: boolean }>('POST', path, { name, private: true, has_issues: true, description: 'What we ask of the machines of each other, with kalfa' });
				say(io, `Made ${repository} on GitHub, private.`);
			}
			if (!found.private) throw new KalfaError(`${repository} is public, so everybody could read the errands and write into them; give a private one`);
			await makeLabels(github, repository);
			editSettings(io.env, (settings) => {
				turnOn(settings, TEAM_MODULE, registry, io.env);
				writeTeam(settings, { repository, folder: io.cwd });
			});
			say(io, `This machine is in the team of ${repository}, as ${me}. It takes no errands yet: kalfa team open does that, and kalfa team ask <person> gives one.`);
			return 0;
		},
	};
}

type Values = ReturnType<typeof parseOpen>['values'];
const parseOpen = (args: string[]) =>
	parseCommandArgs(args, {
		to: { type: 'string', multiple: true },
		for: { type: 'string', multiple: true },
		'at-most': { type: 'string' },
		harness: { type: 'string' },
		login: { type: 'string', multiple: true },
		env: { type: 'string', multiple: true },
		shut: { type: 'string', multiple: true },
		'no-walls': { type: 'boolean' },
		'dry-run': { type: 'boolean' },
	});

/** The terms with what was given now over those from before. */
function termsWith(values: Values, before: Terms | undefined, host: string | undefined, io: Io): Terms {
	const { env } = io;
	const to = values.to ?? before?.to ?? [];
	const projects = values.for ?? before?.projects;
	if (!projects?.length) throw new UsageError('say for which projects, such as --for "github.com/owner/*"');
	const most = values['at-most'] === undefined ? (before?.['at-most'] ?? 2) : Number(values['at-most']);
	if (!Number.isInteger(most) || most < 1 || most > 20) throw new UsageError('--at-most takes a number from 1 to 20');
	const isBooster = host !== undefined && basename(host) === 'booster';
	const harness = isBooster ? undefined : (values.harness ?? before?.harness ?? HARNESSES.find((name) => programsOnPath(env, name).length));
	const isOwn = values.login ? values.login.includes('own') : (before?.['own-login'] ?? false);
	const logins = values.login?.filter((each) => each !== 'own').map((each) => variable('login', each));
	const kept = values.login || values.env ? [...(logins ?? []), ...(values.env ?? []).map((each) => variable('env', each))] : Object.entries(before?.env ?? {});
	if (to.length && !isOwn && !(logins ? logins.length : kept.length)) throw new KalfaError(WHOSE_LOGIN);
	const usual = PRIVATE.map((name) => join(homeOf(env), name)).filter((path) => existsSync(path));
	const shut = [...new Set([...(before?.shut ?? usual), ...(values.shut ?? []).map((path) => resolve(io.cwd, path))])];
	const walls = !values['no-walls'] && (before?.walls ?? true);
	return { to, projects, 'at-most': most, ...(harness && { harness }), ...(kept.length && { env: Object.fromEntries(kept) }), 'own-login': isOwn, shut, walls };
}

function checkTerms(terms: Terms, host: string | undefined, io: Io, wallsMissing: OpenDeps['whyNoWalls']): void {
	if (!host) throw new KalfaError(`no session host is here, in which agents run: open ${HOSTS.join(' or ')}, or run this in a terminal of one`);
	const isBooster = basename(host) === 'booster';
	if (isBooster && (terms.walls || terms.env)) throw new KalfaError('booster starts its own harness, so kalfa can put up no walls there and give no variables: --no-walls --login own, and only for people who may see all that you do');
	const why = terms.walls ? wallsMissing(io.env) : undefined;
	if (why) throw new KalfaError(`no walls can be put up here: ${why}. --no-walls opens the machine without them, for people who may see all that you do`);
	if (!isBooster && !terms.harness) throw new UsageError('say what their agents run in, such as --harness castro');
	if (!projectsHere(terms, io.env).size) throw new KalfaError(`no checkout on this machine is of ${terms.projects.join(', ')}; kalfa knows one once a session started in it`);
}

function termsFacts(terms: Terms, repository: string, { env }: Io): Fact[] {
	const here = [...projectsHere(terms, env).keys()];
	const others = allFolders(env).size - here.length;
	const login = [...Object.entries(terms.env ?? {}).map(([name, value]) => `${name}=${/KEY|TOKEN|SECRET/i.test(name) ? '…' : value}`), ...(terms['own-login'] ? ['your own login'] : [])];
	const shut = [...(terms.shut ?? []).map((path) => short(path, env)), ...(others > 0 ? [`the checkouts of ${plural(others, 'other project')}`] : [])];
	return [
		['people', terms.to.join(', ') || 'you alone'],
		['projects', [terms.projects.join(', '), `here: ${here.map((key) => key.split('/').at(-1)).join(', ')}`]],
		['at once', plural(terms['at-most'], 'errand')],
		['runs', [terms.harness ?? 'the usual harness of the host', ...(login.length ? [`on ${login.join(', ')}`] : [])]],
		['shut', terms.walls ? shut.join(', ') : 'nothing: they reach all that you do'],
		['repository', repository],
	];
}

function open({ gitHubOf, service, whyNoWalls: wallsMissing }: OpenDeps): Command {
	return {
		name: 'open',
		audience: 'person',
		summary: 'Take errands on this machine, from now on',
		usage: '[--to <person>]... [--for <pattern>]... [--login own|<NAME=value>]... [--at-most <n>] [--harness <name>] [--shut <folder>]... [--no-walls] [--dry-run]',
		about: 'It asks for the terms once and keeps them: kalfa team open alone opens the machine again on the same ones.',
		options: [
			['--to', 'whose errands it takes, by their name on GitHub; your own it always takes, also from your phone'],
			['--for', 'the projects, as patterns of their keys, such as "github.com/owner/*"'],
			['--login', 'what the agents run on: own, or a variable by which the harness finds another login'],
			['--env', 'another variable for the agents, as NAME=value'],
			['--at-most', 'how many errands are at work at once; 2 without it'],
			['--harness', 'what the agents run in, such as castro or claude'],
			['--shut', 'a folder that the agents can neither read nor write; your documents and the checkouts of other projects are shut by themselves'],
			['--no-walls', 'without the system to hold them: the agents reach all that you do'],
			['--dry-run', 'shows the terms and opens nothing'],
		],
		async run(args, io) {
			const { values } = parseOpen(args);
			const team = requireTeam(io.env);
			const host = hostHere(io.env) ?? team.host;
			const terms = termsWith(values, team.terms, host, io);
			checkTerms(terms, host, io, wallsMissing);
			const name = machineName(io.env).name;
			const isDry = values['dry-run'] === true;
			if (!isDry) {
				await gitHubOf(team.folder ?? io.cwd, io.env).me();
				setTeam(io.env, { terms, host, open: true } as Partial<TeamSettings>);
				service.start(io.env);
			}
			printDetail(io, { title: `${name} ${isDry ? 'would be' : 'is'} open`, facts: termsFacts(terms, team.repository, io) });
			if (!isDry) say(io, '', `It watches for errands from now on, also after a restart, and stays awake on its charger${process.platform === 'darwin' ? ' with the lid open' : ''}. An agent there does what it is asked with your rights behind these walls, so open it only to people you would lend this machine to. kalfa team close ends it.`);
			return 0;
		},
	};
}

/** Closes the machine: the service ends, and its sign on GitHub goes. */
async function closeMachine({ gitHubOf, service }: OpenDeps, team: TeamSettings, io: Io): Promise<void> {
	service.end(io.env);
	setTeam(io.env, { open: false });
	try {
		await hideMachine(gitHubOf(team.folder ?? io.cwd, io.env), team.repository, machineName(io.env).name);
	} catch (error) {
		io.err(`Its sign on GitHub is still there: ${(error as Error).message}`);
	}
}

/** What closing leaves behind: the sessions of the errands that go on. */
const leftWords = (env: NodeJS.ProcessEnv): string[] => {
	const held = allHeld(env).filter(({ ends }) => !ends);
	return held.length ? [`${plural(held.length, 'session')} of errands stay open: ${held.map(({ number, title }) => `${number} (${title})`).join(', ')}. What people write there is heard once the machine is open again.`] : [];
};

const close = (deps: OpenDeps): Command => ({
	name: 'close',
	audience: 'person',
	summary: 'Take no more errands on this machine; the terms stay',
	usage: '',
	async run(args, io) {
		parseCommandArgs(args, {});
		await closeMachine(deps, requireTeam(io.env), io);
		say(io, `${machineName(io.env).name} is closed. kalfa team open opens it again on the same terms.`, ...leftWords(io.env));
		return 0;
	},
});

const leave = (deps: OpenDeps): Command => ({
	name: 'leave',
	audience: 'person',
	summary: 'Leave the team: close the machine and forget the terms',
	usage: '',
	async run(args, io) {
		parseCommandArgs(args, {});
		const team = requireTeam(io.env);
		await closeMachine(deps, team, io);
		editSettings(io.env, (settings) => {
			turnOff(settings, TEAM_MODULE, deps.registry, io.env);
			settings.deleteIn(['settings', TEAM_MODULE]);
		});
		say(io, `This machine has left the team of ${team.repository}. The repository is as it was.`, ...leftWords(io.env));
		return 0;
	},
});

export const openCommands = (deps: OpenDeps): Command[] => [join_(deps), open(deps), close(deps), leave(deps)];
