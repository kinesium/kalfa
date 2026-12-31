// What `kalfa agents continue` knows before it changes anything (ADR 0004): the
// open Tasks whose session or code is on another machine, and for each one what
// would go on with it here, or why that cannot be now. All of it comes from
// this machine: the Shared home as of the last sync, the checkouts here and the
// session host. The list and the click ask the same questions, so the list says
// what the click would do. continue-run.ts does it.
import { existsSync } from 'node:fs';
import type { RefusalJson } from '../../src/cli/json.ts';
import type { CodeThereJson, ContinueReason } from './json.ts';
import { Refusal, refusedJson } from '../../src/cli/refusal.ts';
import type { AgentHost, Doing, HostAgentSession, HostOf } from '../../src/core/agent-host.ts';
import { type Agent, ownersOf, readRegistry, TASK_ROLES, type TaskRole } from '../../src/core/agents.ts';
import { KalfaError } from '../../src/core/errors.ts';
import { checkoutsOf } from '../../src/core/git.ts';
import { type HostSession, isElsewhere, sessionHere } from '../../src/core/host-session.ts';
import { readLine } from '../../src/core/line-of-work.ts';
import { allLayers, projectKey } from '../../src/core/memory/home.ts';
import { isShared, placeOf, twoHomes } from '../../src/core/memory/homes.ts';
import { isLineOf, namedRoles } from '../../src/core/own-task.ts';
import { mainCheckout } from '../../src/core/private-dir.ts';
import { repoRootOf } from '../../src/core/project.ts';
import { samePath } from '../../src/core/same-path.ts';
import { loadSettings } from '../../src/core/settings.ts';
import { knownCheckouts, MOVE_RECORDS, outsideLayer } from '../../src/core/task-checkouts.ts';
import { taskBranches, type TaskRecord } from '../../src/core/task-record.ts';
import { roleOfTask } from '../../src/core/task-role.ts';
import { lastWrite, scanRecordsOf } from '../../src/core/task-store.ts';
import { type Block, bothWentOn, type CodeStop, codeThere, type CodeThere, isJoinedIn, isSameThere, type Machines, machinesOf, newestOf, type Offer, offersOf, type OtherMachine, readStop, reasonLine, stateHere, stopBlock, type StopKind, type Trouble } from '../sync/api.ts';
import { reportingCheckout } from './start.ts';
import { scanThreads, type Thread } from './threads.ts';
import { isFinished } from './work-over.ts';

/** A Task of a Shared project. */
export interface Work {
	record: TaskRecord;
	project: string;
	role: TaskRole;
	/** The Task that lists it as a part: an orchestrator's, or that of a worker that leads. */
	partOf?: Work;
}

/** A session in work on another machine, and what it did when that one last said so. */
export type SessionThere = HostSession & { state?: Doing };

/** Open work whose session or code is on another machine. */
export interface AwayWork extends Work {
	/** That machine, and the session in work on it there as it last said. */
	from: { machine: string; said?: OtherMachine; inWork?: SessionThere };
	/** Its code there, for a Task with a branch, and the machine that has it. */
	code?: CodeThereJson;
	/** The one checkout there that `code` tells of. */
	shown?: Pick<CodeThere, 'machine' | 'checkout'>;
	codeOn: string;
	/** The code that comes; more than one when no machine went on from another. */
	offers: Offer[];
}

/** This machine as one run of the command sees it: each question is asked once. */
export interface View {
	env: NodeJS.ProcessEnv;
	/** The Shared home. */
	home: string;
	machines: Machines;
	/** The work of every Shared project, open and closed, the last written first. */
	work: Work[];
	/** The records that cannot be read, a line each. */
	problems: string[];
	agentOf(project: string): Agent | undefined;
	threadOf(id: string): Thread | undefined;
	/** The live sessions with an agent in them; refused where the host does not say them. */
	host(): { host: AgentHost; sessions: HostAgentSession[] };
	/** The main checkout that the host has of the project. */
	folderOf(project: string): string | undefined;
	/** The host for what the sync asks of it, with the same sessions at each question; none where this machine has no host. */
	hostOf: HostOf;
	/** All that the other machines sent, and of it what no machine went on from. */
	sent: Offer[];
	offers: Offer[];
	/** What another machine has of code that is not here. */
	news: CodeThere[];
	/** Whether the branch here has all of an offer's code, as right after a join that no look at the checkout has seen yet. */
	isJoined(offer: Offer): boolean;
}

/** What `read` gives, or the refusal that it ends with. */
export function orRefused<T>(read: () => T): { value?: T; refused?: RefusalJson } {
	try {
		return { value: read() };
	} catch (error) {
		const refused = refusedJson(error);
		if (!refused) throw error;
		return { refused };
	}
}

function once<T>(make: () => T): () => T {
	let made: { value: T } | undefined;
	return () => (made ??= { value: make() }).value;
}

function perKey<T>(make: (key: string) => T): (key: string) => T {
	const made = new Map<string, T>();
	return (key) => {
		if (!made.has(key)) made.set(key, make(key));
		return made.get(key)!;
	};
}

/** The role of the session that goes on with the Task: where the record leaves two, the one that has it says it, here or on the machine that said it is in work there. */
function roleOf(record: TaskRecord, project: string, { others }: Machines, env: NodeJS.ProcessEnv, hostOf: () => AgentHost | undefined): TaskRole {
	if (namedRoles(record).length < 2) return roleOfTask(record, env, hostOf) ?? 'worker';
	const said = others.flatMap(({ state }) => state?.sessions ?? []).find((session) => session.task === record.id && session.project === project);
	return roleOfTask(record, env, hostOf) ?? TASK_ROLES.find((role) => role === said?.role) ?? 'orchestrator';
}

const NO_HOST = 'going on with work here needs a session host with Agents, such as booster or Casterm, on this machine';

/** What the host says, as a refusal where it does not answer. */
function asked<T>(ask: () => T): T {
	try {
		return ask();
	} catch (error) {
		throw error instanceof KalfaError ? new Refusal('no-host', `${error.message.trim()}, so nothing was changed here`) : error;
	}
}

/** The live sessions that a prompt can reach. */
export const agentSessions = (host: AgentHost): HostAgentSession[] => asked(() => host.sessions()).filter(({ shell, ended }) => !shell && !ended);

/** The Task Records of every Shared project, each with the one that has it as its part. */
function sharedWork(env: NodeJS.ProcessEnv, home: string, roleIn: (record: TaskRecord, project: string) => TaskRole): Pick<View, 'work' | 'problems'> {
	const problems: string[] = [];
	const work = allLayers(home)
		.filter(({ name, label }) => name === 'project' && isShared(env, label))
		.flatMap((layer): Work[] => {
			const scan = scanRecordsOf(layer);
			problems.push(...scan.problems);
			return scan.records.map((record) => ({ record, project: layer.label, role: roleIn(record, layer.label) }));
		})
		.sort((a, b) => lastWrite(b.record).getTime() - lastWrite(a.record).getTime());
	for (const whole of work) {
		if (whole.record.header.status !== 'open') continue;
		for (const part of whole.record.header.parts ?? []) {
			if (!('task' in part)) continue;
			const own = work.find(({ record, project }) => record.id === part.task && project === (part.project ?? (part.repo ? projectKey(part.repo) : whole.project)));
			if (own) own.partOf = whole;
		}
	}
	return { work, problems };
}

/** None on a machine that does not sync. */
export function viewOf(env: NodeJS.ProcessEnv, hostOf: HostOf): View | undefined {
	const machines = machinesOf(env);
	if (!machines) return undefined;
	const home = twoHomes(env)!.shared;
	const threads = once(() => scanThreads([home]).threads);
	const agents = once(() => readRegistry(home));
	const theHost = once(() => hostOf(env));
	const listed = once(() => theHost()!.sessions());
	const sessions = once(() => agentSessions({ ...theHost()!, sessions: listed }));
	const folderOf = perKey((project) => {
		const folder = asked(() => theHost()?.folderOf(project));
		return folder && mainCheckout(folder);
	});
	const sent = offersOf(env, machines);
	return {
		env,
		home,
		machines,
		...sharedWork(env, home, (record, project) => roleOf(record, project, machines, env, theHost)),
		agentOf: (project) => ownersOf(agents(), project)[0],
		threadOf: (id) => threads().find((thread) => thread.id === id),
		host() {
			const host = theHost();
			if (!host) throw new Refusal('no-host', NO_HOST);
			return { host, sessions: sessions() };
		},
		folderOf,
		hostOf() {
			const host = theHost();
			return host && { ...host, sessions: listed };
		},
		sent,
		offers: newestOf(sent),
		news: codeThere(env, machines),
		isJoined({ bundle, machine, checkout }) {
			try {
				const main = folderOf(bundle.project);
				return !!main && isJoinedIn(main, bundle, { machine, checkout });
			} catch (error) {
				// A host that does not answer is what refuses the work, and no reason to lose it from the list.
				if (error instanceof Refusal) return false;
				throw error;
			}
		},
	};
}

/** The session that the records say has the work: the Task Record, or for a request's Task the thread. */
export function holderOf({ record: { header } }: Pick<Work, 'record'>, view: Pick<View, 'threadOf'>): HostSession | undefined {
	const thread = header.thread ? view.threadOf(header.thread) : undefined;
	return header.session ?? header.starter ?? thread?.taker ?? thread?.sessions?.receiver;
}

/** The session in work on the Task that each machine last said. */
export const inWorkOn = ({ record, project }: Pick<Work, 'record' | 'project'>, { others }: Pick<Machines, 'others'>): Map<string, SessionThere> =>
	new Map(
		others.flatMap(({ name, state, doing }) => {
			const session = state?.sessions?.find((each) => each.task === record.id && each.project === project);
			return session ? [[name, { host: session.host, id: session.id, machine: name, state: doing?.[session.id] }] as const] : [];
		}),
	);

const isCodeOf = ({ record, project }: Work, code: { project: string; branch?: string; task?: string } | undefined): boolean =>
	!!code && code.project === project && ((code.branch !== undefined && taskBranches(record.header).includes(code.branch)) || code.task === record.id);

/** The code of an offer, as a document says it. */
export const comesJson = ({ about, bundle: { commits, edits, untracked, 'left-out': leftOut, made } }: Offer): CodeThereJson => ({ state: 'comes', commits, edits: !!edits, files: about?.files, untracked: untracked.names.length + untracked.more, leftOut: leftOut.length, made });

/** The same of code that did not go out. */
export const heldJson = ({ machine, about }: CodeThere): CodeThereJson => ({ state: 'held', why: about?.why ?? `kalfa sync away on ${machine} says why` });

/** The code of the work that is on another machine and not here: what comes, or why none does. */
function codeOf(work: Work, holder: string | undefined, { env, offers, news, machines, isJoined }: View): Pick<AwayWork, 'offers' | 'code' | 'shown'> {
	if (!taskBranches(work.record.header).length) return { offers: [] };
	const own = offers.filter(({ machine, checkout, bundle }) => isCodeOf(work, bundle) && news.some((found) => found.machine === machine && found.checkout === checkout)).filter((offer) => !isJoined(offer));
	const [first] = own;
	if (first) return { offers: own, shown: first, code: comesJson(first) };
	const held = news.find((found) => isCodeOf(work, found.held));
	if (held) return { offers: [], shown: held, code: heldJson(held) };
	// What cannot be read does not say whose code it is, so it counts for the work that is there.
	const there = machines.others.find(({ name }) => name === holder);
	const unread = there?.problem ?? news.find(({ machine, problem }) => machine === holder && problem)?.problem;
	if (unread) return { offers: [], code: { state: 'unknown', why: unread } };
	return { offers: [], code: { state: 'none', ...(there && isSameThere(env, there, (code) => isCodeOf(work, code)) && { same: true }) } };
}

/**
 * The work as what another machine has; none when it is all here. The records
 * say who has it. Where they name no session, as for a Task that was started by
 * hand, what the other machines say does: a session that stayed open there after
 * its Task came here has it no more.
 */
export function awayOf(work: Work, view: View): AwayWork | undefined {
	if (work.record.header.status !== 'open') return undefined;
	const named = holderOf(work, view);
	const inWork = inWorkOn(work, view.machines);
	const holder = named ? (isElsewhere(named, view.env) ? named.machine : undefined) : inWork.keys().next().value;
	const { offers, code, shown } = codeOf(work, holder, view);
	const codeOn = shown?.machine ?? holder;
	if (!codeOn) return undefined;
	const machine = holder ?? codeOn;
	return { ...work, from: { machine, said: view.machines.others.find(({ name }) => name === machine), inWork: inWork.get(machine) }, code, shown, codeOn, offers };
}

/** Where the work goes on here, and who does it. */
export interface Ground {
	agent: Agent;
	host: AgentHost;
	/** The main checkout of the repository. */
	main: string;
	/** The checkout that is on the branch of the work, when there is one; the main checkout for work with no branch. */
	path?: string;
	/** The session that had the work here before and is still open. */
	own?: HostAgentSession;
	/** The sessions in that checkout with other work. */
	others: HostAgentSession[];
}

function mainFor({ project, role }: Work, agent: Agent, view: View): string {
	const { env } = view;
	const { host } = view.host();
	const main = view.folderOf(project);
	if (!main) {
		const clone = knownCheckouts(env, []).find((each) => projectKey(each) === project);
		throw clone
			? new Refusal('not-in-booster', `${project} is cloned here, in ${clone}, and it is not in ${host.name}'s Project list; add it there`)
			: new Refusal('no-checkout', `${project} is not cloned on this machine: clone it, and add it to ${host.name}'s Project list`);
	}
	const outside = outsideLayer(env, main);
	if (outside) throw new KalfaError(`the Task Records of ${main} are ${outside}, so a session there does not see this Task; there: ${MOVE_RECORDS}`);
	return reportingCheckout(agent, role, { host: { ...host, folderOf: () => main }, settings: loadSettings(env), place: placeOf(env, project), env });
}

const hostWords = (host: AgentHost, { id, role }: HostAgentSession): string => `${host.name} session ${id}${role ? ` (${role})` : ''}`;

/** Whether the session is on the work: by its line of work, and where it has none by the branch of its checkout `path`, as its own commands take it (own-task.ts). */
export function hasWork({ record }: Pick<Work, 'record'>, main: string, path: string, session: HostAgentSession, host: AgentHost, env: NodeJS.ProcessEnv): boolean {
	const line = readLine(env, sessionHere(host.name, session.id, env));
	if (line) return isLineOf(record, main, line);
	if (!taskBranches(record.header).length || session.role === 'orchestrator' || session.role === 'request') return false;
	return session.role !== 'worker' || !samePath(path, main);
}

/** The session of this machine that leads the work: the one its record names, or for a Task with a branch the live worker on it; none while another machine has it. */
export function leaderHere(work: Work, view: View): HostSession | undefined {
	const { record, project } = work;
	const { env } = view;
	if (record.header.session) return isElsewhere(record.header.session, env) ? undefined : record.header.session;
	const main = view.folderOf(project);
	if (!main || !taskBranches(record.header).length || awayOf(work, view)) return undefined;
	const { host, sessions } = view.host();
	const lead = sessions.find(({ id, role }) => {
		const line = role === 'worker' ? readLine(env, sessionHere(host.name, id, env)) : undefined;
		return !!line && isLineOf(record, main, line);
	});
	return lead && sessionHere(host.name, lead.id, env);
}

/** The live sessions in the checkout `path`. */
export const sessionsIn = (path: string, sessions: readonly HostAgentSession[]): HostAgentSession[] => sessions.filter(({ dir }) => samePath((existsSync(dir) && repoRootOf(dir)) || dir, path));

/** The sessions among `there` that are at other work than the one with the id `own`; a finished one has none. */
export const othersAmong = (there: readonly HostAgentSession[], own: string | undefined, host: AgentHost, env: NodeJS.ProcessEnv): HostAgentSession[] => there.filter((session) => session.id !== own && !isFinished(session, host, env));

/** The checkout of the work and the sessions in it. Refused is only what is wrong with this machine. */
export function groundOf(work: Work, view: View): Ground {
	const { record, project, role } = work;
	const agent = view.agentOf(project);
	if (!agent) throw new Refusal('no-agent', `no Agent owns ${project}, so no session can go on with its work here; kalfa agents add, in its folder, gives it one`);
	const { host, sessions } = view.host();
	const main = mainFor(work, agent, view);
	const { branch } = record.header;
	if (!branch) return { agent, host, main, path: main, own: sessions.find((session) => session.role === role && hasWork(work, main, main, session, host, view.env)), others: [] };
	const path = checkoutsOf(main).find((checkout) => checkout.branch === branch && existsSync(checkout.path))?.path;
	const there = path ? sessionsIn(path, sessions) : [];
	const own = path ? there.find((session) => hasWork(work, main, path, session, host, view.env)) : undefined;
	return { agent, host, main, path, own, others: othersAmong(there, own?.id, host, view.env) };
}

/** Refuses a session that cannot take the work back now: its files would change under it, and its prompt would wait. */
export function checkOwn({ record: { id } }: Work, own: HostAgentSession, host: AgentHost, from: string): void {
	const session = `${hostWords(host, own)} here, which had Task ${id} before it went on on ${from},`;
	if (own.doing === 'working') throw new Refusal('at-work', `${session} is at work. When its turn has ended, the same step goes on with the Task there`);
	if (own.doing === 'asking') throw new Refusal('asks', `${session} has a question to you open, from before the Task moved. Answer or dismiss it there; then the same step goes on with the Task`);
	if (!own.doing) throw new Refusal('no-host', `${session} is open, and this ${host.name} does not say whether it is at work; update ${host.name}, or end the session`);
}

/** Refuses a checkout that sessions with other work are in. */
export function checkOthers({ record: { id } }: Work, { path, others, host }: Pick<Ground, 'path' | 'others' | 'host'>): void {
	if (!others.length) return;
	const [work, are, them] = others.length === 1 ? ['works', 'is', 'it'] : ['work', 'are', 'them'];
	throw new Refusal('checkout-in-use', `${others.map((session) => hostWords(host, session)).join(' and ')} ${work} in ${path}, where Task ${id} would go on, and ${are} not on this Task; end ${them} first`);
}

/** Refuses code that is there and cannot come. */
function checkCode({ record: { id }, codeOn, code, offers }: AwayWork): void {
	const [first, second] = offers;
	if (first && second) {
		const { branch } = first.bundle;
		const names = [...new Set(offers.map(({ machine }) => machine))];
		const where = names.length > 1 ? `${names.join(' and ')} each have unfinished code of Task ${id}` : `${names[0]} has unfinished code of Task ${id} in more than one checkout`;
		throw new Refusal('code-on-two', `${where}, and none went on from the other: join them on one machine and push ${branch}, or take one of them with kalfa sync pickup ${branch}${names.length > 1 ? ' --from <machine>' : ''}`);
	}
	if (code?.state === 'held') throw new Refusal('code-held', `the code of Task ${id} did not go out from ${codeOn}, so the work would go on without it: ${code.why}`);
	if (code?.state === 'unknown') throw new Refusal('old-kalfa', `what ${codeOn} says of its code cannot be read here, so the work could go on without it: ${code.why}`);
}

/** The refusal where a person has to act before the sync here takes in what the others sent. */
export function syncRefusal({ kind, reason, wayOut }: Pick<Block, 'reason' | 'wayOut'> & Trouble): Refusal {
	return new Refusal(kind === 'old-kalfa' ? 'old-kalfa' : 'sync-blocked', [`this machine does not take in what the others sent: ${reasonLine(reason)}`, ...(wayOut ? [wayOut] : [])].join('\n'));
}

/** Refuses what is here while it can be old for as long as nobody acts. What keeps only the send back does not matter to work that comes here. */
function checkSync(home: string): void {
	const stop = readStop(home);
	const { blocks } = stateHere(home);
	const block = stop ? stopBlock(stop) : (blocks?.home ?? blocks?.take);
	if (block) throw syncRefusal(block);
}

const REASONS: Record<StopKind, ContinueReason> = { here: 'changes-here', both: 'both-went-on', gone: 'code-held', moved: 'busy', offline: 'offline' };

/** What stops the code, as the refusal of the step. */
export const refusalOf = ({ kind, message }: CodeStop): Refusal => new Refusal(REASONS[kind], message);

/** Refuses work whose branch went on here too, for the list: as far as that is known without the remote. The step itself finds it out with the code of the other machine here. */
export function checkBranch({ record: { id }, project, offers: [offer] }: AwayWork, { main }: Ground, { work }: View): void {
	const isAlone = work.every((each) => each.record.id !== id || each.project === project);
	const stop = offer && bothWentOn(main, offer.bundle, offer, `kalfa agents continue ${id}${isAlone ? '' : ` --project ${project}`}`);
	if (stop) throw refusalOf(stop);
}

/** What goes on with the work here; refused, with nothing changed, where something stands in the way. */
export function readyFor(work: AwayWork, view: View): Ground {
	checkSync(view.home);
	const ground = groundOf(work, view);
	checkCode(work);
	if (ground.own) checkOwn(work, ground.own, ground.host, work.from.machine);
	checkOthers(work, ground);
	return ground;
}
