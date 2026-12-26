// Goes on here with a Task that another machine has, in one step (ADR 0004): it
// takes in what the machines sent, brings the code, has a session go on, and
// moves the Task to this machine. The records change last. Until then the Task
// is still the other machine's, so a run that is refused, or that something
// ends at any point, is done again by the same command: it finds the code that
// is here already, and by a note the session that it was about to start or to
// prompt.
import { rmSync } from 'node:fs';
import { z } from 'zod';
import type { Adapter } from '../../src/adapters/adapter.ts';
import type { Io } from '../../src/cli/io.ts';
import type { ContinuedJson, ContinueReason } from '../../src/cli/json.ts';
import { plural } from '../../src/cli/output.ts';
import { Refusal } from '../../src/cli/refusal.ts';
import type { HostAgentSession, HostOf } from '../../src/core/agent-host.ts';
import { KalfaError } from '../../src/core/errors.ts';
import { hasCommit } from '../../src/core/git.ts';
import { type HostSession, isElsewhere, sessionHere, sessionWords } from '../../src/core/host-session.ts';
import { readLine, writeLine } from '../../src/core/line-of-work.ts';
import { tryFileLock } from '../../src/core/memory/home-lock.ts';
import { twoHomes } from '../../src/core/memory/homes.ts';
import { notPushed } from '../../src/core/task-record.ts';
import { changeRecord } from '../../src/core/task-store.ts';
import { KEPT_DAYS } from '../sync/apply-bundle.ts';
import { askOrigin, bringCode, type Brought, commitsAhead, plainWorktree } from '../sync/bring-code.ts';
import { CodeStop, type StopKind } from '../sync/code-stop.ts';
import { followRules } from '../sync/command.ts';
import { machinesOf, workWords } from '../sync/machines.ts';
import { clearUnfinished } from '../sync/new-worktree.ts';
import type { AskWithoutLogin } from '../sync/private-remote.ts';
import { goingOnPath, pickupLockPath, readJson, writeJson } from '../sync/sync-folder.ts';
import { OTHER_SYNC_MS, syncHome } from '../sync/sync.ts';
import { agentSessions, awayOf, type AwayWork, checkOthers, checkOwn, type Ground, groundOf, readyFor, sessionsIn, type View, viewOf, type Work } from './continue-look.ts';
import { type CodeHere, continuePrompt } from './continue-prompts.ts';
import { moveSide, sideHeldBy } from './elsewhere.ts';
import { setStarter } from './start.ts';
import { isLive } from './threads.ts';

export interface ContinueDeps {
	hostOf: HostOf;
	/** The harnesses, whose files a new worktree gets. */
	adapters: ReadonlyMap<string, Adapter>;
	/** Brings the harnesses' rule files to the Personal layer as it is now; gives what went wrong. */
	writeRules: () => string[];
	/** Sends what waits, with the code of this checkout, in a process of its own. */
	startSend: (checkout: string) => void;
	ask?: AskWithoutLogin;
	/** How long to wait for another run and for another sync here, when not as long as a person waits for a click. */
	waitMs?: number;
}

/** How long another run on this machine may take before this one gives up. */
const OTHER_RUN_MS = 45_000;
/** How long the remote of the memory may take to say what is new, and then how long the code may take, with origin. */
const SYNC_MS = 20_000;
const CODE_MS = 60_000;
/** A note is of a run that was stopped this long ago at most; an older one says nothing of the sessions here now. */
const NOTE_MS = 60 * 60_000;

const noteSchema = z.object({
	project: z.string(),
	task: z.string(),
	/** The checkout that the session works in. */
	dir: z.string(),
	/** The sessions that lived before. */
	others: z.array(z.string()),
	/** The open session that was to get the prompt; none when a new one was to start. */
	prompted: z.string().optional(),
	at: z.iso.datetime({ offset: true }),
});

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Runs `work` as the only one that brings code to this machine: the same step clicked twice waits for the first, then finds it done. */
async function alone<T>(home: string, waitMs: number, work: () => Promise<T>): Promise<T> {
	for (const end = Date.now() + waitMs; ; await pause(200)) {
		const lock = tryFileLock(pickupLockPath(home));
		if (lock) {
			try {
				return await work();
			} finally {
				lock.release();
			}
		}
		if (Date.now() >= end) throw new Refusal('busy', 'another run that brings work to this machine is still going on; try again when it is done');
	}
}

/** Takes in what the machines sent. Without the remote what is known here has to do, and why it did not answer is given back. */
async function receive(io: Io, { ask, writeRules, waitMs = OTHER_SYNC_MS }: ContinueDeps): Promise<string | undefined> {
	const result = await syncHome(io.env, { send: false, limitMs: SYNC_MS, waitMs, ask });
	followRules(result, io, writeRules);
	switch (result.outcome) {
		case 'refused':
			throw new Refusal('sync-blocked', `the sync here needs something first: ${result.reason}${result.wayOut ? `\n${result.wayOut}` : ''}`);
		case 'stopped':
			throw new Refusal('sync-blocked', `a merge of the sync waits for a person since ${result.stop!.at}: kalfa sync now shows it`);
		case 'busy':
			throw new Refusal('busy', 'another sync is at work here; try again when it is done');
		case 'failed':
			return result.reason;
		default:
			return undefined;
	}
}

/** The Task that the command names. */
function workNamed(id: string, project: string | undefined, { work, problems }: View): Work {
	const named = work.filter(({ record, project: own }) => record.id === id && (!project || own === project));
	const open = named.filter(({ record }) => record.header.status === 'open');
	const [found, other] = open.length ? open : named;
	if (!found) throw new Refusal('unknown-task', [`no Task ${id}${project ? ` of ${project}` : ''} in the Shared projects`, ...(problems.length ? ['These Task Records cannot be read here:', ...problems] : [])].join('\n'));
	if (other) throw new Refusal('two-projects', `Task ${id} is in more than one project: ${named.map((each) => each.project).join(', ')}; name one with --project`);
	if (!open.length) throw new Refusal('closed', `Task ${id} is closed${found.record.header.closed ? ` since ${found.record.header.closed}` : ''}, so there is nothing to go on with`);
	return found;
}

/** A Task with nothing on another machine: a session here has it, as after the same step before. */
function hereAlready(work: Work, view: View): ContinuedJson {
	const { record: { id, header: { branch } }, project, role } = work;
	const { own, agent, host, path } = groundOf(work, view);
	if (!own) throw new Refusal('not-elsewhere', `nothing of Task ${id} is on another machine, and no session here works on it`);
	return { action: 'continue', task: id, project, agent: agent.name, role, how: 'here', session: sessionHere(host.name, own.id, view.env), dir: path!, branch, notes: [] };
}

const REASONS: Record<StopKind, ContinueReason> = { here: 'changes-here', gone: 'code-held', moved: 'busy', offline: 'offline' };

/** The code of the work as it is in its checkout here. */
interface CodeOnGround extends CodeHere {
	path: string;
	notes: string[];
}

/** git keeps the time at which a machine said something in whole seconds. */
const SECOND = 1000;

/**
 * Whether the code of the last Section came out of the other machine. A Section
 * can be here before the code that goes with it, and then the work would go on
 * without that. Gives a line where its commit is not to be found, though the
 * machine has said all it has.
 */
function checkLastSection({ record, offers }: AwayWork, main: string, { machines }: View): string | undefined {
	const { machine, commit, unpushed = 0, closedAt } = record.sections.at(-1) ?? {};
	if (!machine || !commit || machine === machines.here || hasCommit(main, commit)) return undefined;
	const sent = offers.find((offer) => offer.machine === machine)?.bundle;
	if (sent?.head === commit) return undefined;
	const said = sent ? Date.parse(sent.made) : Date.parse(machines.others.find(({ name }) => name === machine)?.at ?? '') + SECOND;
	const at = `the last Section closed on ${machine} at commit ${commit.slice(0, 12)}`;
	if (unpushed && !(closedAt && said >= Date.parse(closedAt))) throw new Refusal('code-held', `${at}, with ${notPushed(unpushed)}, and ${machine} has not sent them yet; they come once it is online and its turn has ended`);
	return sent ? undefined : `${at}, which is not here and not on origin`;
}

const codeNotes = ({ bundle, applied }: Brought, machine: string): string[] => {
	const { untracked, 'left-out': leftOut } = bundle;
	return [
		...untracked.names.map((name) => `${name} stayed on ${machine}, since git does not know it there`),
		...(untracked.more ? [`${plural(untracked.more, 'more file')} that git does not know stayed on ${machine}`] : []),
		...leftOut.map(({ path, why }) => `the content of ${path} stayed on ${machine}: ${why}`),
		...(applied.kept ? [`what the checkout had before is kept for ${KEPT_DAYS} days under ${applied.kept}`] : []),
	];
};

/** What a build of a new worktree says only when it failed. */
const buildNotes = (built: string | undefined): string[] => (built?.startsWith('kalfa setup build failed') ? [built] : []);

/** Brings the code to its checkout here, or makes that where all of it is on origin. */
async function bring(work: AwayWork, ground: Ground, view: View, { adapters }: ContinueDeps): Promise<CodeOnGround> {
	const { env, home } = view;
	const { main, host, own } = ground;
	const options = { env, home, main, adapters, now: new Date(), deadline: Date.now() + CODE_MS };
	const note = checkLastSection(work, main, view);
	const [offer] = work.offers;
	if (offer) {
		/** Whether the sessions are as they were before the network was asked. */
		const beforeChange = () => {
			const sessions = agentSessions(host);
			const still = sessions.find(({ id }) => id === own?.id);
			if (own && !still) throw new Refusal('busy', `${host.name} session ${own.id}, which had the Task here, ended at this moment; try again`);
			if (still) checkOwn(work, still, host, work.from.machine);
			if (ground.path) checkOthers(work, { ...ground, others: sessionsIn(ground.path, sessions).filter(({ id }) => id !== own?.id) });
		};
		const brought = await bringCode(offer, { ...options, ...(ground.path && { path: ground.path }), asksOrigin: true, beforeChange });
		return { path: brought.path, branch: brought.bundle.branch, brought, ahead: brought.ahead, notes: [...codeNotes(brought, offer.machine), ...buildNotes(brought.built)] };
	}
	const branch = work.record.header.branch!;
	const fault = await askOrigin(main, options.deadline);
	// What came with this look at origin can be the commit that was missing before it.
	const missing = note && checkLastSection(work, main, view);
	if (missing && fault) throw new Refusal('offline', `${missing}, and ${fault}`);
	const made = ground.path ? undefined : plainWorktree(main, branch, options);
	return {
		path: ground.path ?? made!.path,
		branch,
		ahead: commitsAhead(main, branch),
		notes: [...(missing ? [missing] : []), ...(fault ? [`whether origin has more is not known: ${fault}`] : []), ...(made ? [made.made, ...buildNotes(made.built)] : [])],
	};
}

/** The session that gets the result: the orchestrator here whose part it is, else the Agent's main one, by the word `main` while none lives. */
function starterOf({ partOf, role }: Work, { agent, host, own, sessions }: Ground, env: NodeJS.ProcessEnv): HostSession {
	const whole = partOf?.record.header.session;
	if (whole && !isElsewhere(whole, env)) return whole;
	// A Task that the Operator's own session works on has no other one to tell.
	const teller = role === 'worker' && own && own.role !== 'worker' ? own : sessions.find((session) => session.role === 'main' && session.agent === agent.name);
	return sessionHere(host.name, teller?.id ?? 'main', env);
}

/** The session that a run before this one started, or gave its prompt, and did not write down. */
function sessionOfStoppedRun({ record, project, role }: Work, view: View): { session: HostAgentSession; how: 'started' | 'went-on'; dir: string } | undefined {
	const note = readJson(goingOnPath(view.home), noteSchema);
	if (!note || note.task !== record.id || note.project !== project || Date.now() - Date.parse(note.at) > NOTE_MS) return undefined;
	const { host, sessions } = view.host();
	if (note.prompted) {
		const session = sessions.find(({ id }) => id === note.prompted);
		// One that is idle has not begun, or has ended a turn: a second prompt does no harm.
		return session && session.doing !== 'idle' ? { session, how: 'went-on', dir: note.dir } : undefined;
	}
	const session = sessionsIn(note.dir, sessions).find((each) => {
		const line = readLine(view.env, sessionHere(host.name, each.id, view.env));
		return each.role === role && !note.others.includes(each.id) && (!line || line.task === record.id);
	});
	return session && { session, how: 'started', dir: note.dir };
}

/** Has a session go on in `dir`: the open one of before, when it takes the prompt at once, else a new one. */
function goOnIn(dir: string, prompt: string, work: AwayWork, { agent, host, own, sessions }: Ground, view: View): string {
	const { record: { id }, project, role, from: { machine } } = work;
	const stays = `Task ${id} is still ${machine}'s, its code is in ${dir}, and the same step goes on from there`;
	const note = goingOnPath(view.home);
	writeJson(note, { project, task: id, dir, others: sessions.map((session) => session.id), ...(own && { prompted: own.id }), at: new Date().toISOString() });
	try {
		if (!own) return host.start(dir, agent.name, role, prompt);
		const notReady = host.promptIfReady(own.id, prompt);
		if (notReady === undefined) return own.id;
		// It got nothing, so what it does now is no sign of this run.
		rmSync(note, { force: true });
		const now = agentSessions(host).find((session) => session.id === own.id);
		throw new Refusal(now?.doing === 'asking' ? 'asks' : 'at-work', `${host.name} session ${own.id}, which had Task ${id} here, cannot take it back now: ${notReady}. ${stays}`);
	} catch (error) {
		if (!(error instanceof KalfaError) || error instanceof Refusal) throw error;
		throw new Refusal('not-started', `${host.name} ${own ? `could not give session ${own.id} the prompt` : `could not start the ${role} session`}: ${error.message}. ${stays}`);
	}
}

/** Writes down that the work is here. The Task Record is the last, since the work is the other machine's until it names a session here. */
function moveHere(work: Work, session: HostSession, dir: string, starter: HostSession, main: string, view: View): void {
	const { env } = view;
	const { id, header } = work.record;
	writeLine(env, session, { task: id, repo: dir });
	const thread = header.thread ? view.threadOf(header.thread) : undefined;
	if (thread && isLive(thread) && sideHeldBy(thread, 'receiver', env)) moveSide(thread, 'receiver', starter);
	for (const part of header.parts ?? []) {
		const asked = 'thread' in part ? view.threadOf(part.thread) : undefined;
		if (asked && isLive(asked) && sideHeldBy(asked, 'asker', env)) moveSide(asked, 'asker', session);
	}
	for (const { record, project } of view.work.filter((each) => each.partOf?.record === work.record && each.record.header.status === 'open')) {
		// A part that came here before its orchestrator reports to it from now on.
		const folder = view.folderOf(project);
		if (folder && record.header.starter && !isElsewhere(record.header.starter, env)) setStarter(folder, record, session, env);
	}
	changeRecord(main, id, env, `goes on on ${view.machines.here}: ${sessionWords(session)}`, (record) => record && { ...record, header: { ...record.header, starter, ...(!record.header.branch && { session }) } });
	rmSync(goingOnPath(view.home), { force: true });
}

/** What the Operator should know of the other machine. */
function thereNotes({ record, project, from }: AwayWork, { news }: View, offline: string | undefined): string[] {
	const session = from.said?.state?.sessions?.find((each) => each.task === record.id && each.project === project);
	const loose = news.find(({ machine, held }) => machine === from.machine && held?.project === project && !held.branch && !held.task);
	return [
		...(offline ? [`the remote did not answer, so this goes on with what was known at the last sync: ${offline}`] : []),
		...(session ? [`${from.machine} said last that ${workWords(session)} is in work there; what it does from now on does not come here by itself`] : []),
		...(loose ? [`${from.machine} has unfinished code of ${project} on no branch, which did not go out and can be of this Task: ${loose.about?.why ?? `kalfa sync away there says why`}`] : []),
	];
}

async function continueWork(io: Io, id: string, project: string | undefined, deps: ContinueDeps): Promise<ContinuedJson> {
	const { env } = io;
	const offline = await receive(io, deps);
	const view = viewOf(env, deps.hostOf)!;
	clearUnfinished(view.home);
	const work = workNamed(id, project, view);
	const away = awayOf(work, view);
	if (!away) return hereAlready(work, view);
	const { record: { header: { branch } }, role, from: { machine: from } } = away;
	const done = (how: 'started' | 'went-on', sessionId: string, dir: string, ground: Ground, notes: string[], code?: ContinuedJson['code']): ContinuedJson => {
		const session = sessionHere(ground.host.name, sessionId, env);
		moveHere(work, session, dir, starterOf(work, ground, env), ground.main, view);
		deps.startSend(dir);
		return { action: 'continue', task: id, project: work.project, agent: ground.agent.name, role, from, how, session, dir, branch, code, notes: [...thereNotes(away, view, offline), ...notes] };
	};

	const stopped = sessionOfStoppedRun(away, view);
	if (stopped) return done(stopped.how, stopped.session.id, stopped.dir, groundOf(work, view), []);
	const ground = readyFor(away, view);
	const code = branch ? await bring(away, ground, view, deps) : undefined;
	const dir = code?.path ?? ground.main;
	const partsAway = view.work.filter((each) => each.partOf?.record === work.record && awayOf(each, view)).map((each) => each.record.id);
	const prompt = continuePrompt({ work: away, agent: ground.agent.name, starter: starterOf(work, ground, env), isBack: !!ground.own, code, partsAway });
	const session = goOnIn(dir, prompt, away, ground, view);
	const { bundle, applied } = code?.brought ?? {};
	const came = bundle && { commits: bundle.commits, edits: !!bundle.edits, files: away.offers[0]!.about?.files, untracked: bundle.untracked.names.length + bundle.untracked.more, leftOut: bundle['left-out'].length, kept: applied?.kept };
	const ahead = code?.ahead ? [`origin has ${plural(code.ahead, 'commit')} on ${code.branch} that are not in this code; the session is told to join them`] : [];
	return done(ground.own ? 'went-on' : 'started', session, dir, ground, [...(code?.notes ?? []), ...ahead], came);
}

/** Goes on here with the open Task `id`; a Refusal says why not, and the same call goes on from where this one ended. */
export async function goOn(io: Io, id: string, project: string | undefined, deps: ContinueDeps): Promise<ContinuedJson> {
	const home = twoHomes(io.env)?.shared;
	if (!home || !machinesOf(io.env)) throw new Refusal('no-sync', 'this machine does not sync, so it knows no other one: kalfa sync init shows how it starts');
	try {
		return await alone(home, deps.waitMs ?? OTHER_RUN_MS, () => continueWork(io, id, project, deps));
	} catch (error) {
		throw error instanceof CodeStop ? new Refusal(REASONS[error.kind], error.message) : error;
	}
}
