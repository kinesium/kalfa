// `kalfa sync pickup`: takes the unfinished code that another machine sent, and puts
// it on a worktree here (ADR 0004). Without a name it lists what there is. The
// code of a branch goes to the checkout that is on it, or to a new worktree as
// the start of a worker makes one. Nothing here is written over: what stands in
// the way is named, and what the work went on from stays under a ref. A run that
// was stopped at any point is finished by the same command.
import { existsSync } from 'node:fs';
import { parseCommandArgs, UsageError } from '../../src/cli/command.ts';
import type { Io } from '../../src/cli/io.ts';
import { plural, say } from '../../src/cli/output.ts';
import { agentHostOf, type HostAgentSession, type HostOf } from '../../src/core/agent-host.ts';
import { KalfaError } from '../../src/core/errors.ts';
import { checkoutsOf } from '../../src/core/git.ts';
import { hostSessionOf } from '../../src/core/host-session.ts';
import { tryFileLock } from '../../src/core/memory/home-lock.ts';
import { projectKey } from '../../src/core/memory/home.ts';
import { twoHomes } from '../../src/core/memory/homes.ts';
import { ago } from '../../src/core/recap.ts';
import { repoRootOf } from '../../src/core/project.ts';
import { samePath } from '../../src/core/same-path.ts';
import { taskBranches, taskIdOf } from '../../src/core/task-record.ts';
import { readRecord } from '../../src/core/task-store.ts';
import { isFinished } from '../agents/api.ts';
import { startApart } from './apart.ts';
import { type Brought, bringCode, newestOf, type Offer, offersOf } from './bring-code.ts';
import type { CodeBundle } from './code-bundle.ts';
import { codeLine, codeThere, codeWords, placeWords } from './code-words.ts';
import type { Run, SyncDeps } from './command.ts';
import { KEPT_DAYS } from './kept-code.ts';
import { type HeldCode, machineLine, machinesOf, thereWords } from './machines.ts';
import { clearUnfinished } from './new-worktree.ts';
import { RemoteHome } from './remote-home.ts';
import { syncTarget } from './settings.ts';
import { knownHostsPath, pickupLockPath } from './sync-folder.ts';

/** How long the question to the remote for what is new may take; what is known here already does without an answer. */
const ASK_MS = 15_000;

const offerWords = ({ machine, bundle }: Offer, now: Date): string => `${machine} (as of ${ago(new Date(bundle.made), now)})`;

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

/** Whether the bundle is of the Task or the branch `name`. */
const isOf = ({ branch, task }: CodeBundle, name: string): boolean => [branch, task, taskIdOf(branch)].includes(name);

/**
 * The one bundle that `name` means: of the project of the command's folder when
 * it has one, and never one that another machine went on from. More than one
 * left is the user's choice. `untaken`: what is known of code that cannot come.
 */
function choose(offers: readonly Offer[], name: string, project: string | undefined, untaken: readonly string[], now: Date): Offer {
	const meant = offers.filter(({ bundle }) => isOf(bundle, name));
	const here = meant.filter(({ bundle }) => bundle.project === project);
	const among = here.length ? here : meant;
	const left = newestOf(among);
	const [first, second] = left;
	if (!first) throw new KalfaError(`no other machine sent unfinished code of '${name}', as far as this machine knows; ${untaken.length ? untaken.join('\n') : 'kalfa sync pickup lists what there is'}`);
	if (!second) return first;
	const projects = new Set(left.map(({ bundle }) => bundle.project));
	if (projects.size > 1) throw new KalfaError(`'${name}' is in more than one project: ${[...projects].join(', ')}; run the command in a checkout of the one you mean`);
	const machines = new Set(left.map(({ machine }) => machine));
	if (machines.size === 1) throw new KalfaError(`${first.machine} has unfinished code of '${name}' in more than one checkout: ${left.map(({ bundle }) => bundle.branch).join(', ')}; give the branch, or push the work there`);
	throw new KalfaError(`more than one machine has unfinished code of '${name}': ${left.map((offer) => offerWords(offer, now)).join(', ')}; choose one with --from <machine>`);
}

/** The main checkout here that takes the code: the one whose repository has the branch checked out, else the one around the command, which comes first. */
function mainFor({ bundle }: Offer, mains: readonly string[]): string {
	const own = mains.filter((main) => projectKey(main) === bundle.project);
	const main = own.find((root) => checkoutsOf(root).some(({ branch }) => branch === bundle.branch)) ?? own[0];
	if (!main) throw new KalfaError(`no checkout of ${bundle.project} is known on this machine: clone it, then run this command in it`);
	return main;
}

/** Refuses a checkout that a session works in: its files would change under it. The session that runs the command knows of it, and one that is finished works there no more. */
function checkSessions(env: NodeJS.ProcessEnv, path: string, hostOf: HostOf): void {
	const host = hostOf(env);
	if (!host) return;
	let sessions: HostAgentSession[];
	try {
		sessions = host.sessions();
	} catch (error) {
		if (!(error instanceof KalfaError)) throw error;
		throw new KalfaError(`whether a session works in ${path} is not known, so nothing was changed there: ${error.message}`);
	}
	const own = hostSessionOf(env)?.id;
	const busy = sessions.filter((session) => session.id !== own && !session.shell && samePath(repoRootOf(session.dir) ?? session.dir, path) && !isFinished(session, host, env));
	if (busy.length) throw new KalfaError(`${busy.map(({ id, role }) => `${host.name} session ${id}${role ? ` (${role})` : ''}`).join(' and ')} ${busy.length === 1 ? 'works' : 'work'} in ${path}, so nothing was changed there; ${busy.length === 1 ? 'end it first, or run the command in it' : 'end them first'}`);
}

/** The checkout that is on the branch of the code already, which takes it; none when no one is. */
function checkoutOn(env: NodeJS.ProcessEnv, main: string, { bundle: { branch } }: Offer, hostOf: HostOf): string | undefined {
	const path = checkoutsOf(main).find((checkout) => checkout.branch === branch && existsSync(checkout.path))?.path;
	if (path) checkSessions(env, path, hostOf);
	return path;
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

function listLines(env: NodeJS.ProcessEnv, from: string | undefined, now: Date): string[] {
	const found = codeThere(env).filter(({ machine }) => !from || machine === from);
	const lines = [...found.map((code) => codeLine(code, now)), ...unreadLines(env, from)];
	return lines.length ? lines : [`${from ?? 'No other machine'} has ${from ? 'no ' : ''}unfinished code that is not here`];
}

/** The machines whose state a kalfa of another version wrote, or that is broken: their code is not known here. */
const unreadLines = (env: NodeJS.ProcessEnv, from: string | undefined): string[] => machinesOf(env)!.others.filter(({ name, state }) => !state && (!from || name === from)).map((machine) => machineLine(machine));

/** Why another machine's code of `name` cannot come, for a name that no bundle has; what cannot be read does not say its name. */
function untakenLines(env: NodeJS.ProcessEnv, name: string, from: string | undefined, now: Date): string[] {
	const isOfName = ({ branch, task }: HeldCode) => [branch, task, branch && taskIdOf(branch)].includes(name);
	const untaken = codeThere(env).filter(({ machine, held, problem }) => (!from || machine === from) && (problem || (held && isOfName(held))));
	return [...untaken.map((code) => codeLine(code, now)), ...unreadLines(env, from)];
}

async function pickUp(io: Io, home: string, name: string, from: string | undefined, deps: SyncDeps): Promise<string[]> {
	const now = new Date();
	const { env } = io;
	const offers = offersOf(env, machinesOf(env)!).filter(({ machine }) => !from || machine === from);
	const offer = choose(offers, name, deps.project, untakenLines(env, name, from, now), now);
	const main = mainFor(offer, deps.sharedCheckouts());
	clearUnfinished(home);
	const path = checkoutOn(env, main, offer, deps.hostOf ?? agentHostOf);
	const brought = await bringCode(offer, { env, home, main, ...(path && { path }), adapters: deps.adapters ?? new Map(), now });
	(deps.startSend ?? ((checkout) => startApart(env, 'now', checkout)))(brought.path);
	return resultLines(env, offer, brought, now);
}

export const pickup: Run = async (args, io, deps) => {
	const { values, positionals } = parseCommandArgs(args, { from: { type: 'string' } }, true);
	if (positionals.length > 1) throw new UsageError('give one Task or branch');
	if (!machinesOf(io.env)) throw new KalfaError('this machine does not sync, so it knows no other one: kalfa sync init shows how it starts');
	const home = twoHomes(io.env)!.shared;
	await askMachines(io, home);
	const { from } = values;
	if (from && !machinesOf(io.env)!.others.some(({ name }) => name === from)) throw new KalfaError(`no other machine is named ${from} (kalfa sync machines)`);
	const [name] = positionals;
	if (!name) {
		say(io, ...listLines(io.env, from, new Date()));
		return 0;
	}
	const lock = tryFileLock(pickupLockPath(home));
	if (!lock) throw new KalfaError('another kalfa sync pickup is at work on this machine; try again when it is done');
	try {
		say(io, ...(await pickUp(io, home, name, from, deps)));
		return 0;
	} finally {
		lock.release();
	}
};
