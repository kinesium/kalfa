import type { Adapter } from '../../adapters/adapter.ts';
import { bringNewest, type Builder, goBack, INSTALL_PAGE, standingOf, tryBranch } from '../../core/builds/builder.ts';
import { type Build, buildBefore, liveBuild, programOf } from '../../core/builds/folder.ts';
import { RefusedBuild } from '../../core/builds/outcome.ts';
import { followedKind, followKind, isRunning, type Kind, KINDS, readBuilds } from '../../core/builds/state.ts';
import { packageRoot } from '../../core/package-root.ts';
import { type Command, commandGroup, type CommandGroup, parseCommandArgs, UsageError } from '../command.ts';
import type { Io } from '../io.ts';
import { type BuildJson, type BuildsJson, jsonOption, printJson } from '../json.ts';
import { printDetail } from '../output.ts';

type Refused = NonNullable<BuildsJson['refused']>;
type Tell = Builder['tell'];

const buildJson = ({ dir, version, commit, branch, since }: Build): BuildJson => ({
	kind: branch !== undefined ? 'try' : commit ? 'dev' : 'release',
	version,
	commit,
	branch,
	since: since.toISOString(),
	program: programOf(dir),
});

function buildsJson(env: NodeJS.ProcessEnv, refused?: Refused): BuildsJson {
	const follows = followedKind(env);
	const builds = readBuilds(env);
	const [live, before] = [liveBuild(env), buildBefore(env, builds.fallen)];
	const { state, pause } = standingOf(builds, live);
	const installed = builds.installed?.live === live?.name ? builds.installed?.harnesses : undefined;
	return {
		follows,
		...(follows === 'dev' && {
			state,
			...(pause && state !== 'blocked' && { reason: pause.reason }),
			...(pause && state === 'blocked' && { block: { kind: pause.kind ?? 'other', reason: pause.reason, 'way-out': pause['way-out'], since: pause.since! } }),
		}),
		live: live && { ...buildJson(live), installed },
		before: before && buildJson(before),
		newest: builds.newest,
		looked: builds.looked,
		fell: builds.fell,
		...(isRunning(env) && { busy: true }),
		refused,
	};
}

const nameOf = ({ kind, version, commit, branch }: BuildJson): string => (kind === 'release' ? `release ${version}` : `${kind === 'try' ? `try of ${branch}` : 'dev'} ${commit!.slice(0, 12)} (after ${version})`);

function print(io: Io, { follows, state, reason, block, live, before, newest, fell, busy }: BuildsJson): void {
	printDetail(io, {
		title: `kalfa follows ${follows}`,
		facts: [
			['state', state && [state, block?.reason ?? reason, block?.['way-out']].filter(Boolean).join(': ')],
			['live', live ? `${nameOf(live)}, since ${live.since}` : 'not in the folder of versions'],
			['before', before && `${nameOf(before)}; kalfa setup update back`],
			['develop', newest?.slice(0, 12)],
			['fell', fell && `${fell.commit.slice(0, 12)} at ${fell.at} (${fell.step}): ${fell.reason}`],
			['now', busy && 'a build is being made'],
		],
	});
}

/** Runs `work` and answers with how the builds stand after it. */
async function answer(io: Io, isJson: boolean | undefined, work: (tell: Tell) => void): Promise<number> {
	const fellBefore = readBuilds(io.env).fell?.at;
	let refused: Refused | undefined;
	try {
		work((line) => (isJson ? undefined : io.err(line)));
	} catch (error) {
		if (!(error instanceof RefusedBuild)) throw error;
		refused = { reason: error.reason, message: error.message };
	}
	const builds = buildsJson(io.env, refused);
	if (isJson) {
		printJson(io, { ...builds });
		return 0;
	}
	if (refused) io.err(`kalfa: ${refused.message}`);
	print(io, builds);
	const hasFallen = builds.fell !== undefined && builds.fell.step !== 'back' && builds.fell.at !== fellBefore;
	return refused || hasFallen || builds.state === 'blocked' ? 1 : 0;
}

export function updateCommands(adapters: ReadonlyMap<string, Adapter>, root: () => string = packageRoot): CommandGroup {
	const builderOf = ({ env }: Io, tell: Tell): Builder => ({ env, root: root(), adapters: [...adapters.values()], tell });
	const own: Command = {
		name: 'update',
		audience: 'person',
		summary: 'Bring kalfa to the newest develop, on a machine on dev',
		usage: '[--again] [--json]',
		about: 'It builds the newest develop in a folder of its own and tries it in an empty home and on a copy of the memory. Then the build goes live, or it falls and the live one stays. A machine that follows the releases makes no builds.',
		options: [['--again', 'the newest one also when it fell or was taken back']],
		async run(args, io) {
			const { values } = parseCommandArgs(args, { ...jsonOption, again: { type: 'boolean' } });
			return answer(io, values.json, (tell) => {
				if (followedKind(io.env) === 'release') return tell(`This machine follows the releases: ${INSTALL_PAGE}`);
				if (!bringNewest(builderOf(io, tell), { again: values.again })) tell('Another build is being made at this moment');
			});
		},
	};
	const tryIt: Command = {
		name: 'try',
		audience: 'person',
		summary: 'Run a build of a branch before its merge',
		usage: '<branch> [--json]',
		about: 'It ends when the branch is in develop, or with kalfa setup update back.',
		async run(args, io) {
			const { values, positionals } = parseCommandArgs(args, jsonOption, true);
			const [branch, ...more] = positionals;
			if (!branch || more.length) throw new UsageError('give the name of one branch');
			return answer(io, values.json, (tell) => tryBranch(builderOf(io, tell), branch));
		},
	};
	const back: Command = {
		name: 'back',
		audience: 'person',
		summary: 'Run the version before the live one again',
		usage: '[--json]',
		about: 'The commit that it leaves does not come back by itself; the next one does. It brings the program back, not what a build wrote into the memory: kalfa memory undo does that.',
		async run(args, io) {
			const { values } = parseCommandArgs(args, jsonOption);
			return answer(io, values.json, (tell) => goBack(builderOf(io, tell)));
		},
	};
	const state: Command = {
		name: 'state',
		audience: 'person',
		summary: 'Which build runs, and how it stands to develop',
		usage: '[--json]',
		about: 'It reads files of this machine alone.',
		async run(args, io) {
			const { values } = parseCommandArgs(args, jsonOption);
			return answer(io, values.json, () => {});
		},
	};
	const follow: Command = {
		name: 'follow',
		audience: 'person',
		summary: 'Say what this machine follows: dev or release',
		usage: '<dev|release> [--json]',
		about: 'Yours alone: an agent is refused it. A machine follows the releases until you say otherwise.',
		async run(args, io) {
			const { values, positionals } = parseCommandArgs(args, jsonOption, true);
			const [kind, ...more] = positionals;
			if (!KINDS.includes(kind as Kind) || more.length) throw new UsageError(`give ${KINDS.join(' or ')}`);
			return answer(io, values.json, (tell) => {
				followKind(io.env, kind as Kind);
				if (kind === 'release' && liveBuild(io.env)?.commit) tell(`This dev build stays until a release is installed: ${INSTALL_PAGE}`);
			});
		},
	};
	return commandGroup({ name: 'update', own, commands: [tryIt, back, state, follow] });
}
