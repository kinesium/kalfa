import { existsSync } from 'node:fs';
import { parseCommandArgs, UsageError } from '../../src/cli/command.ts';
import type { Io } from '../../src/cli/io.ts';
import type { FoundJson, FoundSessionJson } from './json.ts';
import { jsonOption, printJson } from '../../src/cli/json.ts';
import { type Detail, printDetail, say } from '../../src/cli/output.ts';
import type { AgentHost, Doing, HostAgentSession, HostOf } from '../../src/core/agent-host.ts';
import { type Agent, agentNamed, ownersOf, readRegistries } from '../../src/core/agents.ts';
import { KalfaError } from '../../src/core/errors.ts';
import { currentBranch } from '../../src/core/git.ts';
import { type HostSession, isElsewhere, sameSession, sessionHere, sessionOfTag, sessionWords } from '../../src/core/host-session.ts';
import { type LineOfWork, readLine, recentLines } from '../../src/core/line-of-work.ts';
import { thisMachine } from '../../src/core/machine-name.ts';
import { allLayers } from '../../src/core/memory/home.ts';
import { homeOfKey, type Place, placeOfProject } from '../../src/core/memory/homes.ts';
import { oneLine } from '../../src/core/one-line.ts';
import { isLineOf } from '../../src/core/own-task.ts';
import { mainCheckout } from '../../src/core/private-dir.ts';
import { loadProject, repoRootOf } from '../../src/core/project.ts';
import { parseShortId, type RequestSide, requestShortId, SHORT_ID_FORM, taskShortId } from '../../src/core/short-id.ts';
import { CONVERSATION } from '../../src/core/session-env.ts';
import { nextLine, SHORT_MAX, type TaskRecord } from '../../src/core/task-record.ts';
import { roleOfTask } from '../../src/core/task-role.ts';
import { isInCheckout, liveAndArchivedIdsOf, liveOrArchivedRecordOf, scanRecords, taskProject } from '../../src/core/task-store.ts';
import { type Machines, machinesOf } from '../sync/api.ts';
import { hasWork, holderOf, inWorkOn } from './continue-look.ts';
import { isTask, knownLine, sessionsOf, sideHeldBy } from './elsewhere.ts';
import { askerWords, isFromConversation, isLive, readThread, type Thread, threadIdsIn } from './threads.ts';
import { waitLine } from './view.ts';

interface FoundTask {
	record: TaskRecord;
	project: string;
}

interface FoundSide {
	thread: Thread;
	side: RequestSide;
}

interface Matches {
	tasks: FoundTask[];
	sides: FoundSide[];
	problems: string[];
}

interface Look {
	env: NodeJS.ProcessEnv;
	place: Place;
	agents: Agent[];
	machines?: Machines;
	host?: AgentHost;
	sessionsHere?: HostAgentSession[];
}

type Holder = Pick<FoundJson, 'elsewhere' | 'session'>;

const SIDES: readonly RequestSide[] = ['asker', 'receiver'];

function orProblem<T>(problems: string[], read: () => T): T | undefined {
	try {
		return read();
	} catch (error) {
		if (!(error instanceof KalfaError)) throw error;
		problems.push(error.message);
		return undefined;
	}
}

function tasksInCheckout(shortId: string, root: string | undefined, env: NodeJS.ProcessEnv): FoundTask[] {
	if (!root || !isInCheckout(env, mainCheckout(root))) return [];
	const project = taskProject(root, env);
	return scanRecords(root, env).records.filter(({ id }) => taskShortId(project, id) === shortId).map((record) => ({ record, project }));
}

function matchesOf(shortId: string, place: Place, root: string | undefined, env: NodeJS.ProcessEnv): Matches {
	const problems: string[] = [];
	const inCheckout = tasksInCheckout(shortId, root, env);
	const inLayers = place.reads.flatMap((home) =>
		allLayers(home)
			.filter(({ name, label }) => name === 'project' && homeOfKey(env, label) === home)
			.flatMap((layer) =>
				liveAndArchivedIdsOf(layer)
					.filter((id) => taskShortId(layer.label, id) === shortId)
					.flatMap((id): FoundTask[] => {
						const record = orProblem(problems, () => liveOrArchivedRecordOf(layer, id));
						return record && !inCheckout.some((own) => own.project === layer.label && own.record.id === id) ? [{ record, project: layer.label }] : [];
					}),
			),
	);
	const sides = place.reads.flatMap((home) =>
		threadIdsIn(home).flatMap((id) =>
			SIDES.filter((side) => requestShortId(id, side) === shortId).flatMap((side): FoundSide[] => {
				const thread = orProblem(problems, () => readThread([home], id));
				return thread ? [{ thread, side }] : [];
			}),
		),
	);
	return { tasks: [...inCheckout, ...inLayers], sides, problems };
}

function lookFrom(place: Place, env: NodeJS.ProcessEnv, hostOf: HostOf, problems: string[]): Look {
	const host = hostOf(env);
	return {
		env,
		place,
		agents: orProblem(problems, () => readRegistries(place.reads)) ?? [],
		machines: orProblem(problems, () => machinesOf(env)),
		host,
		sessionsHere: host && orProblem(problems, () => host.sessions()),
	};
}

function sessionOnThisMachine(named: HostSession, role: string | undefined, { env, host, sessionsHere }: Look): FoundSessionJson {
	const session = sessionHere(named.host, named.id, env);
	if (!sessionsHere || host?.name !== named.host) return { ...session, role };
	const listed = sessionsHere.find(({ id }) => id === named.id);
	const rests = listed?.ended ? (listed.needsUser ? 'stopped' : 'asleep') : undefined;
	return { ...session, name: listed?.name, role: listed?.role ?? role, lives: !!listed, rests, state: rests ? undefined : listed?.doing };
}

const isLineOfTask = ({ record, project }: FoundTask, line: LineOfWork, env: NodeJS.ProcessEnv): boolean =>
	line.task === record.id && existsSync(line.repo) && taskProject(line.repo, env) === project && isLineOf(record, mainCheckout(line.repo), line);

function worksOn(task: FoundTask, session: HostAgentSession, host: AgentHost, env: NodeJS.ProcessEnv): boolean {
	if (session.shell) return false;
	const line = readLine(env, sessionHere(host.name, session.id, env));
	if (line) return isLineOfTask(task, line, env);
	const root = existsSync(session.dir) ? repoRootOf(session.dir) : undefined;
	const { branch } = task.record.header;
	return !!root && !!branch && currentBranch(root) === branch && taskProject(root, env) === task.project && hasWork(task, mainCheckout(root), root, session, host, env);
}

function workingHere(task: FoundTask, role: string | undefined, { env, host, sessionsHere = [] }: Look): HostSession | undefined {
	if (!host) return undefined;
	const working = sessionsHere.filter((session) => worksOn(task, session, host, env));
	const living = working.filter(({ ended }) => !ended);
	const session = living.find((each) => each.role === role) ?? living[0] ?? working[0];
	return session && sessionHere(host.name, session.id, env);
}

function lastHere(task: FoundTask, env: NodeJS.ProcessEnv): HostSession | undefined {
	const [line] = recentLines(env, 1, (each) => isLineOfTask(task, each, env));
	return line && sessionOfTag(line.session, env);
}

const roleOfKind = (kind: FoundJson['kind']): string | undefined => (kind === 'task' ? undefined : kind);

function holderOfTask(task: FoundTask, kind: FoundJson['kind'], look: Look): Holder {
	const { env, machines, place } = look;
	const { header } = task.record;
	const role = roleOfKind(kind);
	const named = holderOf(task, { threadOf: (id) => orProblem([], () => readThread(place.reads, id)) });
	const saidInWork = machines ? inWorkOn(task, machines) : new Map<string, HostSession>();
	const onMachine = (machine: string): Holder => {
		const { host, id } = header.session ?? saidInWork.get(machine) ?? {};
		return { elsewhere: machine, session: host && id ? { host, id, machine, role } : undefined };
	};
	if (isElsewhere(named, env)) return onMachine(named.machine);
	const here = header.session ?? workingHere(task, role, look);
	if (here) return { session: sessionOnThisMachine(here, role, look) };
	const [machine] = named ? [] : saidInWork.keys();
	if (machine) return onMachine(machine);
	const last = lastHere(task, env);
	if (last) return { session: sessionOnThisMachine(last, role, look) };
	const lastMachine = task.record.sections.at(-1)?.machine;
	return lastMachine && lastMachine !== thisMachine(env) ? { elsewhere: lastMachine } : {};
}

function holderOfSide({ thread, side }: FoundSide, look: Look): Holder {
	const roleOf = (session: HostSession) => (side === 'asker' && isFromConversation(thread) ? CONVERSATION : sameSession(thread.sessions?.[side], session) ? 'request' : undefined);
	const away = sideHeldBy(thread, side, look.env);
	if (away) return { elsewhere: away.machine, session: { ...away, role: roleOf(away) } };
	const here = sessionsOf(thread, side).flatMap((session) => (session ? [sessionOnThisMachine(session, roleOf(session), look)] : []));
	return { session: here.find(({ lives, rests }) => lives && !rests) ?? here.find(({ lives }) => lives) ?? here[0] };
}

const kindOf = (record: TaskRecord, { env, host }: Look): FoundJson['kind'] => roleOfTask(record, env, () => host) ?? (record.header.parts ? 'orchestrator' : 'task');

function taskJson(task: FoundTask, look: Look): FoundJson {
	const { record, project } = task;
	const { goal, status, branch } = record.header;
	const kind = kindOf(record, look);
	return {
		kind,
		open: status === 'open',
		agent: ownersOf(look.agents, project)[0]?.name,
		project,
		task: { id: record.id, goal, status, branch, record: record.path },
		next: nextLine(record),
		...holderOfTask(task, kind, look),
	};
}

function nextOfThread(thread: Thread): string | undefined {
	const { status, to, waits } = thread;
	if (waits) return waitLine(thread);
	if (status === 'open') return `Agent ${to} takes the request`;
	if (status === 'taken') return `Agent ${to} does the work and answers`;
	if (status === 'question') return `${askerWords(thread)} replies to the question`;
	if (status === 'answered') return `${askerWords(thread)} checks the answer`;
	return undefined;
}

function sideJson(found: FoundSide, look: Look): FoundJson {
	const { thread, side } = found;
	const { id, summary, status, from, to, home } = thread;
	const agent = side === 'receiver' ? to : isFromConversation(thread) ? undefined : from.agent;
	return {
		kind: 'request',
		open: isLive(thread),
		agent,
		project: agent && agentNamed(look.agents, agent, home)?.store,
		request: { id, side, summary, status, from: from.agent, to },
		next: nextOfThread(thread),
		...holderOfSide(found, look),
	};
}

const DOES: Record<Doing, string> = { idle: 'it lives and is idle', working: 'it lives and is at work', asking: 'it lives and waits for the answer to a question' };

const RESTS: Record<NonNullable<FoundSessionJson['rests']>, string> = { asleep: 'it sleeps, and a prompt wakes it', stopped: 'its program has ended, and only the user can start it again, in the session host' };

function lifeWords({ lives, rests, state }: FoundSessionJson): string {
	if (lives === undefined) return 'whether it lives is not known, since no session host answered';
	if (!lives) return 'it has ended';
	if (rests) return RESTS[rests];
	return state ? DOES[state] : 'it lives';
}

function sessionText({ session, elsewhere }: FoundJson): string {
	if (elsewhere) return session ? `${sessionWords(session)}, another machine; whether it lives is not known here` : `none is known here; the work is on ${elsewhere}, another machine`;
	if (!session) return 'none is known on this machine';
	const { name, role } = session;
	return `${name ? `"${name}", ` : ''}${sessionWords(session)}${role ? ` (${role})` : ''}; ${lifeWords(session)}`;
}

function thereText({ elsewhere, task, project, request }: FoundJson, { machines }: Look): string | undefined {
	if (!elsewhere) return undefined;
	const isOn = task ? isTask(task.id, project!) : ({ threads }: { threads?: string[] }) => !!threads?.includes(request!.id);
	return knownLine({ by: { machine: elsewhere }, isOn }, machines, new Date());
}

const KIND_WORDS: Record<FoundJson['kind'], string> = { worker: 'worker', orchestrator: 'orchestrator', task: 'Task of a session, which no other session started', request: 'request session' };

function detailOf(shortId: string, found: FoundJson, look: Look): Detail {
	const { kind, agent, project, task, request, next } = found;
	return {
		title: `${shortId} · ${task ? `Task ${task.id}` : `Request ${request!.id}`}`,
		facts: [
			['kind', request ? `${request.side === 'asker' && request.from === CONVERSATION ? 'conversation' : KIND_WORDS[kind]}, the side of the ${request.side}` : KIND_WORDS[kind]],
			['agent', agent],
			['project', project],
			['branch', task?.branch],
			['between', request && `${request.from} → ${request.to}`],
			['goal', oneLine(task?.goal ?? request!.summary, SHORT_MAX)],
			['status', task?.status ?? request!.status],
			['next', oneLine(next ?? 'not recorded', SHORT_MAX)],
			['session', sessionText(found)],
			['there', thereText(found, look)],
			['whole', task ? task.record : `kalfa agents request show ${request!.id}`],
		],
	};
}

function nothingFound(shortId: string, { kind }: Place, problems: readonly string[]): KalfaError {
	return new KalfaError(
		[
			`no worker, orchestrator, Task or request session has the short id ${shortId}`,
			...(kind === 'shared' ? ['Only the Shared projects were searched, since this folder is in one of them'] : []),
			...(problems.length ? ['These records cannot be read here:', ...problems] : []),
			'Ask the user to read the id again',
		].join('\n'),
	);
}

export async function runFind(args: string[], io: Io, hostOf: HostOf): Promise<number> {
	const { values, positionals } = parseCommandArgs(args, jsonOption, true);
	const [text, ...others] = positionals;
	if (!text || others.length) throw new UsageError('give one short id');
	const shortId = parseShortId(text);
	if (!shortId) throw new UsageError(`'${text}' is no short id: ${SHORT_ID_FORM}`);

	const project = loadProject(io.cwd);
	const place = placeOfProject(io.env, project);
	const { tasks, sides, problems } = matchesOf(shortId, place, project?.root, io.env);
	if (!tasks.length && !sides.length) throw nothingFound(shortId, place, problems);

	const look = lookFrom(place, io.env, hostOf, problems);
	const found = [...tasks.map((task) => taskJson(task, look)), ...sides.map((side) => sideJson(side, look))].sort((a, b) => Number(b.open) - Number(a.open));
	if (values.json) {
		printJson(io, { shortId, found, problems });
		return 0;
	}
	if (found.length > 1) say(io, `${found.length} pieces of work have the short id ${shortId}. Ask the user which one is meant, by their names, before you act on one.`, '');
	found.forEach((each, i) => {
		if (i) say(io, '');
		printDetail(io, detailOf(shortId, each, look));
	});
	for (const problem of problems) io.err(`kalfa agents find: ${problem}`);
	return 0;
}
