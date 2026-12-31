// The session host as the host of Agents (ADR 0005): it lists its live
// sessions with the Agent and role each was started with, starts a session for
// an Agent with its first prompt, types a prompt into a live session, and hears
// when the work of a session is over: its Task was closed, whatever came of it,
// or its request thread is done or dropped. The host then keeps the session until
// the user has seen the report, and ends it itself. It also tells the user that a
// result waits for a session (waiting-results.ts). booster is one, and so is each
// program that speaks the contract (src/contract/host.ts). Herdr knows no Agents,
// so a session in Herdr gets its threads at its session start instead.
import { execFileSync } from 'node:child_process';
import { z } from 'zod';
import { type Role, ROLES } from './agents.ts';
import { type BoosterExec, boosterCli, boosterProjects, boosterWithin } from './booster.ts';
import { HostRefused, KalfaError } from './errors.ts';
import { contractHost, hostExec } from '../contract/host.ts';
import { boosterSession, contractSession, herdrSession, type HostName, hostNameOf, hostSessionOf } from './host-session.ts';
import { projectKey } from './memory/home.ts';
import { oneLine } from './one-line.ts';
import { onPath } from './path-lookup.ts';
import { CONVERSATION, HOST_ENV } from './session-env.ts';
import { resultOfPrompt } from './waiting-results.ts';

/** What the agent of a session does: its turn has ended and nothing that it started runs on, it asks the user something, or anything else. */
export type Doing = 'idle' | 'asking' | 'working';

/** One live session of the host. */
export interface HostAgentSession {
	/** The host's id of the session. */
	id: string;
	dir: string;
	/** The name that the host shows, the user's own before any other. */
	name?: string;
	task?: string;
	/** The Agent and role the session was started with; none for a session started without. */
	agent?: string;
	role?: Role;
	/** A shell of the user's, where a prompt would be typed as a command. */
	shell?: boolean;
	/** None where the host does not say it. */
	doing?: Doing;
	/** The host's id of the session that this one asks in place of the user, since it leads the work that this one is a part of. Only booster says it; none for one that asks the user. */
	owner?: string;
	/** Its agent's program does not run now, and the host keeps its place for the user: it sleeps, and a prompt wakes it. */
	ended?: boolean;
	/** Of one with `ended`: a prompt does not wake it, only the user starts its program again. In booster that program ended by itself. */
	needsUser?: boolean;
}

/** The work that a session was started for, once it is over: its closed Task, with one line on what came of it, or its request thread. */
export type EndedWork = { task: string; text: string } | { request: string };

/** The host is older than the role: it starts no session with it, and nothing was started. */
export class UnknownRole extends HostRefused {}

export interface AgentHost {
	readonly name: HostName;
	/** The live sessions. */
	sessions(): HostAgentSession[];
	/** The folder of the repository with the project key `key`, from the host's Project list. */
	folderOf(key: string): string | undefined;
	/** Starts an agent session for `agent` in `dir` with `prompt` as its first; returns its id. Throws HostRefused when the host itself says that it started none, as UnknownRole when it is older than `role`; after another fault the session can still come. */
	start(dir: string, agent: string, role: Role, prompt: string): string;
	/** Sends `text` to the session `id` as its agent's next turn: booster keeps it while the agent works or asks, and while the user's unsent text stands in the input. Throws why, in a few words, when the host did not take it. */
	prompt(id: string, text: string): void;
	/** Sends `text` only when the agent of the session `id` takes it at once: else nothing is sent, and it returns why, in a few words. Throws as `prompt` does. */
	promptIfReady(id: string, text: string): string | undefined;
	/** Ends the session `id` once its agent's turn has ended, after the prompts that wait in it; so a session may close itself. */
	closeWhenIdle(id: string): void;
	/** Ends the session `id` as closeWhenIdle does, as one that did its Task: the host keeps showing it, with `text`, until the user has seen the result. A host older than this only ends it. `text` is one line with words in it. Throws why, in a few words, when the host does not end it. */
	closeFinished(id: string, task: string, text: string): void;
	/** Says that the work of the session `id` is over, once its agent's turn has ended. The host keeps the session until the user has seen the report, and then ends it itself; until then it still takes a prompt. Returns false when the host is older than this, and then nothing has changed. Throws why, in a few words, when the host refuses or gives no answer; after no answer it can still have taken it. */
	retire(id: string, work: EndedWork): boolean;
	/**
	 * Tells the user that a result waits: for the session `session`, or for the
	 * main sessions of `agent` when that one does not live or none is given; a
	 * conversation has no `agent`. `line`
	 * says what ended. `repository` is the project key of a closed Task, since two repositories of an
	 * Agent can have a Task with one id; the end of a request has none. Throws why, in a few words, when the host tells no one.
	 */
	resultWaits(agent: string | undefined, session: string | undefined, line: string, repository?: string): void;
	readonly shows?: { sessions: string; talk: (id: string) => string };
}

/**
 * Ends the session `id`, whose work is over; returns whether it ends by itself. A
 * host older than `retire` ends a session with its turn, before the user has seen
 * anything of it, so there one whose Task does not hold (`holds`) stays open.
 */
export function endSession(host: AgentHost, id: string, work: EndedWork, holds = true): boolean {
	if (host.retire(id, work)) return true;
	if (!holds) return false;
	if ('request' in work) host.closeWhenIdle(id);
	else host.closeFinished(id, work.task, work.text);
	return true;
}

/** Whether a program typed `prompt` into the session for another one, whose work waits on it: kalfa through its host (a request thread's nudge, the first prompt of a worker or an orchestrator, the result of a worker for its owner), or booster itself, which tells an owner that a part of its work asks or stopped. One with a result's id is of an older kalfa, and can still wait in the host's queue. */
export const isAgentPrompt = (prompt: string): boolean => /^(kalfa (request \S+|worker|worker result|orchestrator)|booster part \S+ (asks|stopped)): /.test(prompt) || !!resultOfPrompt(prompt);

const isRole = (value: unknown): value is Role => ROLES.some((role) => role === value);

/** A session as `booster list -json` prints it, as far as kalfa reads it. */
interface BoosterSession {
	id?: unknown;
	dir?: unknown;
	name?: unknown;
	title?: unknown;
	workName?: unknown;
	brief?: { task?: unknown };
	kind?: unknown;
	kalfaAgent?: unknown;
	kalfaRole?: unknown;
	status?: { state?: unknown; background?: unknown };
	owner?: { session?: unknown } | null;
	stopped?: { asleep?: unknown } | null;
}

/** booster's states are starting, working, waiting and idle; an idle agent with background tasks wakes by itself when they end. */
function doingOf({ status }: BoosterSession): Doing | undefined {
	if (typeof status?.state !== 'string') return undefined;
	if (status.state === 'waiting') return 'asking';
	return status.state === 'idle' && !status.background ? 'idle' : 'working';
}

function sessionOf(session: BoosterSession): HostAgentSession[] {
	const { id, dir, name: given, title, workName, brief, kind, kalfaAgent: agent, kalfaRole: role, stopped } = session;
	const owner = session.owner?.session;
	if (typeof id !== 'string' || typeof dir !== 'string') return [];
	const doing = doingOf(session);
	const isText = (each: unknown): each is string => typeof each === 'string' && !!each.trim();
	const name = [given, workName, title].find(isText);
	const task = brief?.task;
	const needsUser = !!stopped && !stopped.asleep && role !== CONVERSATION;
	return [{ id, dir, ...(name && { name }), ...(isText(task) && { task }), agent: typeof agent === 'string' && agent ? agent : undefined, role: isRole(role) ? role : undefined, shell: kind === 'shell', ...(doing && { doing }), ...(isText(owner) && { owner }), ...(stopped ? { ended: true } : {}), ...(needsUser && { needsUser }) }];
}

/** booster's status for a wrong command line, also for a command it does not know; its whole usage text is on stderr then. */
const BOOSTER_USAGE = 2;
/** Its status for a prompt that the agent could not take at once, so nothing was typed; the reason is on stderr. */
const BOOSTER_NOT_READY = 3;

/** Why a run of booster's `command` failed, on one line: the first one on its stderr, without the time its log writes before it. */
function boosterFailure(command: string, error: unknown): string {
	const { status, stderr, message } = error as { status?: number; stderr?: string; message: string };
	if (status === BOOSTER_USAGE) return `booster does not know the command '${command}'`;
	const [first = ''] = (stderr?.trim() || message).split('\n', 1);
	return `booster ${command}: ${first.replace(/^\d{4}\/\d\d\/\d\d \d\d:\d\d:\d\d /, '')}`;
}

/** How booster's core says that it does not know a session's role. */
const REFUSED_ROLE = /\bis not a role\b/;
/** How booster passes on that its core answered, and started no session: with the request, then the reason. A core that did not answer in time can still start it. */
const REFUSED_START = /^booster new: POST \/api\/sessions: /;

/** booster through its command line: `list -json`, `project list -json`, `new`, `prompt`, `close -idle`, with `-until-seen` for a session whose work is over, and `result`. */
export function boosterAgentHost(exec: BoosterExec = boosterCli): AgentHost {
	const closeWhenIdle = (id: string): void => void exec(['close', '-idle', id]);
	const prompt = (id: string, text: string): void => {
		try {
			exec(['prompt', id, text]);
		} catch (error) {
			throw new KalfaError(boosterFailure('prompt', error));
		}
	};
	const resultWaits: AgentHost['resultWaits'] = (agent, session, line, repository) => {
		try {
			exec(['result', ...(agent ? ['-agent', agent] : []), ...(session ? ['-session', session] : []), ...(repository ? ['-repository', repository] : []), line]);
		} catch (error) {
			// A booster older than -repository kept nothing.
			if (repository && (error as { status?: number }).status === BOOSTER_USAGE) return resultWaits(agent, session, line);
			throw new KalfaError(boosterFailure('result', error));
		}
	};
	return {
		name: 'booster',
		sessions() {
			let data: unknown;
			try {
				data = JSON.parse(exec(['list', '-json']));
			} catch (error) {
				throw new KalfaError(boosterFailure('list -json', error));
			}
			if (!Array.isArray(data)) throw new KalfaError('booster list -json printed no list');
			return data.flatMap(sessionOf);
		},
		folderOf: (key) => boosterProjects(exec)?.find((project) => projectKey(project.dir) === key)?.dir,
		start(dir, agent, role, prompt) {
			try {
				return exec(['new', '-kind', 'claude', '-dir', dir, '-agent', agent, '-role', role, '-prompt', prompt]).trim();
			} catch (error) {
				const reason = boosterFailure('new', error);
				if (REFUSED_ROLE.test(reason)) throw new UnknownRole(reason);
				throw (error as { status?: number }).status === BOOSTER_USAGE || REFUSED_START.test(reason) ? new HostRefused(reason) : new KalfaError(reason);
			}
		},
		prompt,
		promptIfReady(id, text) {
			try {
				exec(['prompt', '-if-ready', id, text]);
			} catch (error) {
				const { status } = error as { status?: number };
				if (status === BOOSTER_NOT_READY) return boosterFailure('prompt', error).replace(/^booster prompt: (?:not ready: )?/, '');
				// A booster older than -if-ready typed nothing, and keeps the prompt for the next turn where it has to.
				if (status !== BOOSTER_USAGE) throw new KalfaError(boosterFailure('prompt', error));
				prompt(id, text);
			}
			return undefined;
		},
		closeWhenIdle,
		closeFinished(id, task, text) {
			try {
				exec(['close', '-idle', '-finished', task, id, text]);
			} catch (error) {
				// A booster older than -finished ended nothing.
				if ((error as { status?: number }).status === BOOSTER_USAGE) return closeWhenIdle(id);
				throw new KalfaError(boosterFailure('close', error));
			}
		},
		retire(id, work) {
			const ended = 'task' in work ? ['-finished', work.task, id, work.text] : ['-request', work.request, id];
			try {
				exec(['close', '-idle', '-until-seen', ...ended]);
				return true;
			} catch (error) {
				// A booster older than -until-seen changed nothing.
				if ((error as { status?: number }).status === BOOSTER_USAGE) return false;
				throw new KalfaError(boosterFailure('close', error));
			}
		},
		resultWaits,
		shows: { sessions: 'booster list', talk: (id) => `booster transcript ${id}` },
	};
}

/** Finds the Agent host of a machine; the tests give a fake one. */
export type HostOf = (env: NodeJS.ProcessEnv) => AgentHost | undefined;

/** The Agent host of this machine: the one of this session, else booster when its program is on PATH. For a caller that has no time to wait for it, each question to it ends after `timeout` ms. */
export const hostWithin =
	(timeout?: number): HostOf =>
	(env) => {
		const program = env[HOST_ENV];
		const isOther = program !== undefined && hostSessionOf(env)?.host === hostNameOf(program);
		if (onPath(env, 'booster') && !isOther) return boosterAgentHost(boosterWithin(timeout));
		return program ? contractHost(hostNameOf(program), hostExec(program, timeout), env) : undefined;
	};

export const agentHostOf: HostOf = hostWithin();

/** A step of an agent that can cause a payment, as the user reads it: the same tool, folder and input are the same step. */
export interface PaymentStep {
	tool: string;
	/** Where a shell command runs; a tool of a MCP server has no folder. */
	cwd?: string;
	input: Readonly<Record<string, unknown>>;
}

export interface PaymentQuestion {
	/** The harness's id of the tool call. A call that asks again gets the same answer, and spends no second yes. */
	call?: string;
	step: PaymentStep;
}

/**
 * What the host of this session says of the step. `allowed`: the user typed a yes to the question for it, and that yes is
 * spent now. `ask`: how the agent asks the user; without it there is nothing to ask now. `none`: why there is no answer.
 */
export type PaymentAnswer = { allowed: true } | { allowed: false; why?: string; ask?: string } | { none: string };

const line = z.string().transform((text) => oneLine(text, 1_000));
const paymentAnswer = z.union([z.looseObject({ allowed: z.literal(true) }), z.looseObject({ allowed: z.literal(false), why: line.optional(), ask: line.optional() })]);

/** The harness gives up a hook after ten seconds and lets the call run, so the answer comes well before that. */
const PAYMENT_MS = 5_000;

/** The program that carries the user's yes to this session. The one on the PATH is no host of a session that it did not start, and could not tell whose yes it is. */
function paymentHost(env: NodeJS.ProcessEnv): { program: string; args: string[]; session: string } | undefined {
	const booster = boosterSession(env);
	if (booster) return { program: 'booster', args: ['payment', 'take'], session: booster.id };
	const other = herdrSession(env) ? undefined : contractSession(env);
	return other && { program: env[HOST_ENV]!, args: ['kalfa', 'payment'], session: other.id };
}

/** Asks the host of this session whether the user said yes to the step. Only a valid answer with the exit code 0 counts. */
export function askPayment({ call, step }: PaymentQuestion, env: NodeJS.ProcessEnv, timeout = PAYMENT_MS): PaymentAnswer {
	const host = paymentHost(env);
	if (!host) return { none: 'no session host that can carry a yes started this session' };
	const { program, args, session } = host;
	const name = hostNameOf(program);
	let text: string;
	try {
		text = execFileSync(program, args, { env, encoding: 'utf8', input: JSON.stringify({ protocol: 1, session, ...(call && { call }), step }), stdio: ['pipe', 'pipe', 'pipe'], timeout, killSignal: 'SIGKILL' });
	} catch (error) {
		const { status, code, stderr } = error as { status?: number | null; code?: string; stderr?: string };
		if (code === 'ETIMEDOUT') return { none: `${name} gave no answer in ${timeout / 1000} seconds` };
		if (code === 'ENOENT') return { none: `the program of ${name} is not there` };
		if (status === BOOSTER_USAGE) return { none: `this ${name} does not know the question` };
		return { none: `${name} did not answer: ${oneLine(stderr ?? '', 200) || `exit code ${status}`}` };
	}
	try {
		return paymentAnswer.parse(JSON.parse(text));
	} catch {
		return { none: `the answer of ${name} cannot be read` };
	}
}
