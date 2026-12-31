// `kalfa sync pickup`: takes the unfinished code that another machine sent, and puts
// it on a worktree here (ADR 0004). Without a name it lists what there is. The
// code of a branch goes to the checkout that is on it, or to a new worktree as
// the start of a worker makes one. Nothing here is written over: what stands in
// the way is named, and what the work went on from stays under a ref. A run that
// was stopped at any point is finished by the same command.
import { parseCommandArgs, UsageError } from '../../src/cli/command.ts';
import type { Io } from '../../src/cli/io.ts';
import { plural, say } from '../../src/cli/output.ts';
import { agentHostOf } from '../../src/core/agent-host.ts';
import { KalfaError } from '../../src/core/errors.ts';
import { tryFileLock } from '../../src/core/memory/home-lock.ts';
import { twoHomes } from '../../src/core/memory/homes.ts';
import { ago } from '../../src/core/recap.ts';
import { taskBranches } from '../../src/core/task-record.ts';
import { readRecord } from '../../src/core/task-store.ts';
import { startApart } from './apart.ts';
import { type Brought, bringCode } from './bring-code.ts';
import type { CodeBundle } from './code-bundle.ts';
import { codeLine, type CodeThere, codeThere, codeWords, placeWords } from './code-words.ts';
import type { Run, SyncDeps } from './command.ts';
import { KEPT_DAYS } from './kept-code.ts';
import { machineLine, machinesOf, thereWords } from './machines.ts';
import { clearUnfinished } from './new-worktree.ts';
import { isNamed, type Offer, offersOf } from './offers.ts';
import { chooseOffer, placeFor } from './pickup-place.ts';
import { RemoteHome } from './remote-home.ts';
import { syncTarget } from './settings.ts';
import { knownHostsPath, pickupLockPath } from './sync-folder.ts';

/** How long the question to the remote for what is new may take; what is known here already does without an answer. */
const ASK_MS = 15_000;

/** Brings in what the machines say of themselves now. Without the remote the last known state is used, and that is said. */
async function askMachines(io: Io, home: string): Promise<void> {
	const remote = new RemoteHome(home, syncTarget(io.env)!, knownHostsPath(home), Date.now() + ASK_MS);
	try {
		// Another process that reads the same refs at this moment makes git fail once.
		await remote.fetchMachines().catch(() => remote.fetchMachines());
	} catch (error) {
		if (!(error instanceof KalfaError)) throw error;
		io.err(`kalfa sync pickup: what the other machines have is told as of the last sync: ${error.message}`);
	}
}

/** How the work goes on: the Task of a worker in a session that starts for it, every other one in the worktree. */
function nextLine(env: NodeJS.ProcessEnv, path: string, { task, branch }: CodeBundle): string {
	const header = task ? readRecord(path, task, env)?.header : undefined;
	if (task && !header) return `Go on in ${path}, when the record of Task ${task} is here too: kalfa sync now brings it`;
	if (header?.status === 'open' && header.starter && (taskBranches(header).length || !header.parts)) {
		const command = header.thread ? `kalfa agents worker --for ${header.thread} --branch ${branch} --here` : `kalfa agents worker --branch ${branch} --here`;
		return `Task ${task} is of a worker session. To go on with it here: ${command}`;
	}
	return `Go on in ${path}${header?.status === 'open' ? ` (kalfa planner task show --brief --task ${task})` : ''}`;
}

/** A session that was at work on the Task when the other machine last sent: what it writes after that is not here. */
function atWorkLines(env: NodeJS.ProcessEnv, machine: string, { project, task }: CodeBundle): string[] {
	const other = machinesOf(env)!.others.find(({ name }) => name === machine);
	const session = task && other?.state?.sessions?.find((work) => work.task === task && work.project === project);
	return session ? [`${machine} said last that ${thereWords(session, other?.doing?.[session.id])}; what it does from now on is not in this code, so end it there when the work goes on here`] : [];
}

/** What arrived, what stayed where it was, and what comes next. */
function resultLines(env: NodeJS.ProcessEnv, { machine }: Offer, { bundle, path, made, applied, ahead, built }: Brought, now: Date): string[] {
	const { branch, untracked, 'left-out': leftOut } = bundle;
	const what = codeWords(bundle) || 'the commits that origin has';
	return [
		...(made ? [made] : []),
		`${placeWords(bundle)}, from ${machine} as of ${ago(new Date(bundle.made), now)}: ${what}, ${applied.isJoined ? 'all of it here already ' : ''}in ${path}`,
		...(applied.kept ? [`What was here before is kept for ${KEPT_DAYS} days under ${applied.kept}; git stash apply ${applied.kept} puts its edits on a checkout, and git log ${applied.kept}^1 shows its commits`] : []),
		...(ahead ? [`origin has ${plural(ahead, 'commit')} on ${branch} that this code does not have; join the two there: git merge origin/${branch}`] : []),
		...(untracked.names.length ? [`These files stayed on ${machine}, since git does not know them there: ${[...untracked.names, ...(untracked.more ? [`and ${untracked.more} more`] : [])].join(', ')}`] : []),
		...(leftOut.length ? [`The content of these files stayed on ${machine}: ${leftOut.map(({ path: file, why }) => `${file} (${why})`).join(', ')}`] : []),
		...atWorkLines(env, machine, bundle),
		...(built ? [built] : []),
		nextLine(env, path, bundle),
	];
}

/** What the options leave of the code: that of one machine, of one project, or of both. */
interface Only {
	from?: string;
	project?: string;
}

const isOn = (machine: string, { from }: Only): boolean => !from || machine === from;

/** The code that is not here, with what cannot be read, which does not say its project. */
const thereOf = (env: NodeJS.ProcessEnv, only: Only): CodeThere[] => codeThere(env).filter(({ machine, bundle, held, problem }) => isOn(machine, only) && (!only.project || problem !== undefined || (bundle ?? held)?.project === only.project));

function listLines(env: NodeJS.ProcessEnv, only: Only, now: Date): string[] {
	const { from, project } = only;
	const lines = [...thereOf(env, only).map((code) => codeLine(code, now)), ...unreadLines(env, only)];
	return lines.length ? lines : [`${from ?? 'No other machine'} has ${from ? 'no ' : ''}unfinished code${project ? ` of ${project}` : ''} that is not here`];
}

/** The machines whose state a kalfa of another version wrote, or that is broken: their code is not known here. */
const unreadLines = (env: NodeJS.ProcessEnv, only: Only): string[] => machinesOf(env)!.others.filter(({ name, state }) => !state && isOn(name, only)).map((machine) => machineLine(machine));

/** That no bundle has the name, with why another machine's code of it cannot come; what cannot be read does not say its name. */
function noneWords(env: NodeJS.ProcessEnv, name: string, only: Only, now: Date): string {
	const untaken = [...thereOf(env, only).filter(({ held, problem }) => problem || (held && isNamed(held, name))).map((code) => codeLine(code, now)), ...unreadLines(env, only)];
	return `no other machine sent unfinished code of '${name}'${only.project ? ` in ${only.project}` : ''}, as far as this machine knows; ${untaken.length ? untaken.join('\n') : 'kalfa sync pickup lists what there is'}`;
}

async function pickUp(io: Io, home: string, name: string, only: Only, deps: SyncDeps): Promise<string[]> {
	const now = new Date();
	const { env } = io;
	const offers = offersOf(env, machinesOf(env)!).filter(({ machine, bundle }) => isOn(machine, only) && (!only.project || bundle.project === only.project));
	const offer = chooseOffer(offers, { name, around: deps.project, now, none: () => noneWords(env, name, only, now) });
	clearUnfinished(home);
	const { main, path } = placeFor(offer, { env, mains: deps.sharedCheckouts(), hostOf: deps.hostOf ?? agentHostOf });
	const brought = await bringCode(offer, { env, home, main, ...(path && { path }), adapters: deps.adapters ?? new Map(), now });
	(deps.startSend ?? ((checkout) => startApart(env, 'now', checkout)))(brought.path);
	return resultLines(env, offer, brought, now);
}

export const pickup: Run = async (args, io, deps) => {
	const { values: only, positionals } = parseCommandArgs(args, { from: { type: 'string' }, project: { type: 'string' } }, true);
	if (positionals.length > 1) throw new UsageError('give one Task or branch');
	if (!machinesOf(io.env)) throw new KalfaError('this machine does not sync, so it knows no other one: kalfa sync init shows how it starts');
	const home = twoHomes(io.env)!.shared;
	await askMachines(io, home);
	const { from } = only;
	if (from && !machinesOf(io.env)!.others.some(({ name }) => name === from)) throw new KalfaError(`no other machine is named ${from} (kalfa sync machines)`);
	const [name] = positionals;
	if (!name) {
		say(io, ...listLines(io.env, only, new Date()));
		return 0;
	}
	const lock = tryFileLock(pickupLockPath(home));
	if (!lock) throw new KalfaError('another kalfa sync pickup is at work on this machine; try again when it is done');
	try {
		say(io, ...(await pickUp(io, home, name, only, deps)));
		return 0;
	} finally {
		lock.release();
	}
};
