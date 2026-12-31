// One look of the watcher (ADR 0009): it takes the errands that this machine is
// open to, gives their agents what people wrote since, and tells these when an
// agent stands still without a word. What it has to know after a restart is on
// GitHub and in the held errands (held.ts), so a look that fails half-way is
// made up for by the next one.
import { startTask } from '../planner/api.ts';
import { taskWorktree, type TaskWorktreeDeps } from '../../src/cli/task-worktree.ts';
import { localDay } from '../../src/core/active-days.ts';
import type { AgentHost, Doing, HostAgentSession } from '../../src/core/agent-host.ts';
import { KalfaError } from '../../src/core/errors.ts';
import { headCommit } from '../../src/core/git.ts';
import { allFolders } from '../../src/core/known-folders.ts';
import { slugOf } from '../../src/core/memory/record.ts';
import { twoHomes } from '../../src/core/memory/homes.ts';
import { loadProject } from '../../src/core/project.ts';
import { listShares } from '../../src/core/sync-list.ts';
import { DONE_WHEN_PART, taskIdOf } from '../../src/core/task-record.ts';
import { changeRecord, readRecord } from '../../src/core/task-store.ts';
import { gitRun } from '../../src/core/worktree.ts';
import { type Errand, isForAgent, isSamePerson, projectOf, putState, readErrand, type State, tell, untell } from './errand.ts';
import { type GitHub, Unreachable } from './github.ts';
import { allHeld, errandDir, forget, type Held, readHeld, readWords, type Words, writeHeld, writeWords } from './held.ts';
import type { Terms } from './settings.ts';
import { type Walls, writeStarter } from './walls.ts';
import { firstPrompt, nextPrompt, silencePrompt, wordsPrompt } from './words.ts';

export interface WatchDeps extends TaskWorktreeDeps {
	github: GitHub;
	repository: string;
	machine: string;
	/** None while the machine is closed: what it holds goes on, and nothing new is taken. */
	open: Terms | undefined;
	host: AgentHost | undefined;
	now: () => Date;
	log: (line: string) => void;
}

/** What the watcher remembers from one look to the next. */
export interface Seen {
	/** The mark of the last list of errands, and how each errand in it stood. */
	mark?: string;
	stand: Map<number, string>;
	/** Those to look at again though nothing changed on GitHub: they wait for a turn, or for the host. */
	again: Set<number>;
	/** What each session did at the last look, where it did not work. */
	stood: Map<number, Doing>;
}

export const nothingSeen = (): Seen => ({ stand: new Map(), again: new Set(), stood: new Map() });

/** How long a session has at least, before it counts as standing still. */
const SETTLES_MS = 45_000;
const BRANCH_MAX = 40;

interface Listed {
	number: number;
	state: 'open' | 'closed';
	updated_at: string;
	comments: number;
	labels: { name: string }[];
	pull_request?: unknown;
}

/** What tells one stand of an errand from the next: its time alone does not, since GitHub counts it in whole seconds. */
const standOf = ({ updated_at, comments, state, labels }: Listed): string => [updated_at, comments, state, ...labels.map(({ name }) => name)].join(' ');

/** One look: what changed on GitHub, what could not be taken before, and each session at work. */
export async function look(deps: WatchDeps, seen: Seen): Promise<void> {
	const { github, repository, env, log } = deps;
	const me = await github.me();
	const { mark, body } = await github.look<Listed[]>(`/repos/${repository}/issues?assignee=${me}&state=all&sort=updated&direction=desc&per_page=50`, seen.mark);
	const changed = (body ?? []).filter((each) => !each.pull_request && seen.stand.get(each.number) !== standOf(each));
	const isHeld = (number: number) => readHeld(env, number) !== undefined;
	const wanted = new Set(changed.filter(({ number, state }) => state === 'open' || isHeld(number)).map(({ number }) => number));
	// One that was given to somebody else is not in the list any more.
	if (body) for (const { number } of allHeld(env)) if (!body.some((each) => each.number === number)) wanted.add(number);
	for (const number of seen.again) wanted.add(number);
	seen.again.clear();
	const at = new Watched(deps, seen, me);
	for (const number of [...wanted].sort((a, b) => a - b)) {
		try {
			const errand = await readErrand(github, repository, number);
			if (errand) await at.meet(errand);
		} catch (error) {
			seen.again.add(number);
			if (error instanceof Unreachable || !(error instanceof KalfaError)) throw error;
			log(`errand ${number}: ${error.message}`);
		}
	}
	for (const each of changed) seen.stand.set(each.number, standOf(each));
	seen.mark = mark;
	for (const held of allHeld(env)) await at.lookAfter(held);
}

/** Whether people wait for a word of the agent. */
const owesWord = ({ promptedAt }: Held, { saidAt }: Words): boolean => saidAt === undefined || saidAt < promptedAt;

/** The errands that agents work on now; one that stands still takes no other's place. */
export const atWork = (env: NodeJS.ProcessEnv): Held[] => allHeld(env).filter((held) => !held.ends && held.stands !== 'told' && owesWord(held, readWords(env, held.number)));

/** The projects that this machine is open for and has a checkout of, by their keys. */
export const projectsHere = ({ projects }: Pick<Terms, 'projects'>, env: NodeJS.ProcessEnv): Map<string, string> => new Map([...allFolders(env)].filter(([key]) => listShares(projects, key)));

/** What is shut to an errand's session besides what the owner named: the checkouts of the projects that the machine is not open for, and the memory that never leaves it. */
function alsoShut(open: Terms, env: NodeJS.ProcessEnv): string[] {
	const here = projectsHere(open, env);
	const homes = twoHomes(env);
	return [...[...allFolders(env)].flatMap(([key, folder]) => (here.has(key) ? [] : [folder])), ...(homes ? [homes.local] : [])];
}

/** Someone said something for the agent since the machine last wrote. */
function hasNews(errand: Errand, me: string): boolean {
	const last = errand.said.findLast((said) => said.mark?.machine || isForAgent(said, errand, me));
	return !last?.mark?.machine;
}

class Watched {
	readonly #deps: WatchDeps;
	readonly #seen: Seen;
	readonly #me: string;
	#sessions?: HostAgentSession[] | undefined;

	constructor(deps: WatchDeps, seen: Seen, me: string) {
		this.#deps = deps;
		this.#seen = seen;
		this.#me = me;
	}

	async meet(errand: Errand): Promise<void> {
		const held = readHeld(this.#deps.env, errand.number);
		const isMine = errand.isOpen && errand.to.some((name) => isSamePerson(name, this.#me));
		if (!isMine) {
			if (held && !held.ends) this.#finish(held);
		} else if (held && !held.ends) await this.#passOn(errand, held);
		else if (!held) await this.#consider(errand);
	}

	/** Takes a new errand, or says why not. */
	async #consider(errand: Errand): Promise<void> {
		const { open, env, machine, host } = this.#deps;
		const holder = errand.said.findLast(({ mark }) => mark?.says === 'taken')?.mark?.machine;
		if (!open || (holder && holder !== machine)) return;
		// What was refused stays so until its people write again.
		if (errand.state !== 'waiting' && !hasNews(errand, this.#me)) return;
		const { by, number } = errand;
		if (![this.#me, ...open.to].some((name) => isSamePerson(name, by))) return this.#refuse(errand, `It takes no errands of ${by}: its owner opened it to ${open.to.join(', ')}.`);
		if (errand.isAltered) return this.#refuse(errand, `Somebody other than ${by} changed the words of this errand, so it is not taken. Write it anew.`);
		const here = projectsHere(open, env);
		const names = [...here.keys()].map((key) => key.split('/').at(-1)).join(', ');
		const project = projectOf(errand, [...here.keys()]);
		if (!project) return this.#refuse(errand, names ? `Which project is it for? Begin the title with its name, as in \`${names.split(', ', 1)[0]}: …\`. It takes errands for ${names}.` : 'It has no checkout of a project that it is open for.');
		const main = here.get(project);
		if (!main) return this.#refuse(errand, `It takes errands for ${names || 'no project that it has'}, and this one is for ${project}.`);
		const busy = atWork(env).length;
		if (busy >= open['at-most']) return this.#wait(errand, `It waits its turn: ${busy} of ${open['at-most']} errands are at work.`);
		if (!host || !this.#live()) return this.#wait(errand, 'It waits: the program that agents run in does not answer there now.');
		await this.#take(errand, project, main, open, host);
		this.#deps.log(`errand ${number} of ${by} taken: ${errand.title}`);
	}

	async #take(errand: Errand, project: string, main: string, open: Terms, host: AgentHost): Promise<void> {
		const { github, repository, machine, env, now } = this.#deps;
		const { number, title, by, url } = errand;
		const branch = `errand/${number}-${slugOf(title.replace(/^[\w./-]+\s*:/, ''), BRANCH_MAX)}`;
		const claim = await tell(github, repository, number, `**${machine}** works on it, in ${project.split('/').at(-1)} on the branch \`${branch}\`.`, { machine, says: 'taken' });
		// Another machine of the same owner may have taken it at the same moment: the first one has it.
		const after = await readErrand(github, repository, number);
		const first = after?.said.find(({ id, mark }) => mark?.says === 'taken' && !errand.said.some((said) => said.id === id));
		if (first && first.id !== claim) return void (await untell(github, repository, claim));
		try {
			const { path: dir } = taskWorktree(main, branch, this.#deps);
			const task = taskIdOf(branch);
			const worktree = loadProject(dir);
			if (!worktree) throw new KalfaError(`${dir} is no repository`);
			if (readRecord(dir, task, env)?.header.status !== 'open') startTask(worktree, task, { goal: `For ${by} (errand ${number}): ${title}`, doneWhen: `${by} has the answer to errand ${number}, with its proof or why it cannot be done` }, env);
			const heard = after?.said.at(-1)?.id ?? claim;
			const about = { number, title, url, by, project, main, dir, branch, task, heard, promptedAt: now().toISOString() };
			writeWords(env, number, { read: 0 });
			writeHeld(env, { ...about, session: this.#start({ ...about, session: '' }, firstPrompt(about), open, host) });
			await this.#put(number, 'working');
		} catch (error) {
			if (!(error instanceof KalfaError) || error instanceof Unreachable) throw error;
			forget(env, number);
			await this.#refuse(errand, `It could not begin: ${error.message}`);
		}
	}

	/** Starts a session for an errand, as its owner wants them; returns the host's id of it. */
	#start(held: Held, prompt: string, open: Terms, host: AgentHost): string {
		const { env } = this.#deps;
		const { harness, walls: hasWalls, shut = [] } = open;
		// The list from before does not have it.
		this.#sessions = undefined;
		if (!hasWalls && !open.env) return host.startPlain(held.dir, prompt, harness);
		if (!harness) throw new KalfaError('its settings name no harness (kalfa team open --harness)');
		const walls: Walls | undefined = hasWalls ? { shut: [...shut, ...alsoShut(open, env)], worktree: held.dir, main: held.main, sockets: host.sockets() } : undefined;
		return host.startPlain(held.dir, prompt, writeStarter(errandDir(env, held.number), { harness, ...(open.env && { env: open.env }), ...(walls && { walls }) }));
	}

	/** Gives the agent what people wrote since it last heard of them. */
	async #passOn(errand: Errand, held: Held): Promise<void> {
		const { env, host, open, now, log } = this.#deps;
		const last = errand.said.at(-1)?.id ?? held.heard;
		if (last <= held.heard) return;
		if (!errand.said.some((said) => said.id > held.heard && isForAgent(said, errand, this.#me))) return writeHeld(env, { ...held, heard: last });
		const sessions = this.#live();
		// Told again at the next look: what they wrote is not lost while the host is away.
		if (!host || !sessions) return void this.#seen.again.add(held.number);
		let { session } = held;
		if (sessions.some(({ id, ended }) => id === session && !ended)) host.prompt(session, wordsPrompt(held));
		else if (open) session = this.#start(held, nextPrompt(held), open, host);
		else return void (await this.#say(held.number, 'It is closed now, and the session of this errand has ended. It goes on once its owner opens it again.', held));
		const { stands: _, ...rest } = held;
		writeHeld(env, { ...rest, session, heard: last, promptedAt: now().toISOString() });
		this.#seen.stood.delete(held.number);
		await this.#put(held.number, 'working');
		log(`errand ${held.number}: ${held.by} wrote more`);
	}

	/** Has an agent that stands still say something, and tells the people of the errand where it does not. */
	async lookAfter(held: Held): Promise<void> {
		const { env, host, machine, now } = this.#deps;
		const sessions = this.#live();
		if (!host || !sessions) return;
		const session = sessions.find(({ id, ended }) => id === held.session && !ended);
		if (held.ends) return session ? undefined : this.#cleanUp(held);
		if (held.stands === 'told' || !owesWord(held, readWords(env, held.number))) return;
		if (!session) return this.#stands(held, `The session of this errand on ${machine} ended before it answered. Write here what to do next, and another one goes on with its work.`);
		const { doing } = session;
		const before = this.#seen.stood.get(held.number);
		if (doing !== 'idle' && doing !== 'asking') return void this.#seen.stood.delete(held.number);
		this.#seen.stood.set(held.number, doing);
		if (before !== doing || now().getTime() - Date.parse(held.promptedAt) < SETTLES_MS) return;
		this.#seen.stood.delete(held.number);
		if (doing === 'asking') return this.#stands(held, `The agent asks something on the screen of ${machine}, where only ${this.#me} can answer it.`);
		if (held.stands === 'asked') return this.#stands(held, 'The agent ended its turn without a word for you. Write here what to do next.');
		host.prompt(held.session, silencePrompt(held));
		writeHeld(env, { ...held, stands: 'asked', promptedAt: now().toISOString() });
	}

	async #stands(held: Held, text: string): Promise<void> {
		await this.#say(held.number, text, held);
		writeHeld(this.#deps.env, { ...held, stands: 'told' });
		await this.#put(held.number, 'asks');
	}

	/** Ends the work on an errand that its people closed or gave to somebody else. */
	#finish(held: Held): void {
		const { env, host, now, log } = this.#deps;
		try {
			if (this.#live()?.some(({ id }) => id === held.session)) host?.closeWhenIdle(held.session);
		} catch (error) {
			log(`errand ${held.number}: its session stays open: ${(error as Error).message}`);
		}
		const at = now();
		changeRecord(held.dir, held.task, env, 'close', (record) =>
			record?.header.status === 'open' ? { ...record, header: { ...record.header, status: 'closed', closed: localDay(at), 'closed-at': at.toISOString() }, close: new Map([[DONE_WHEN_PART, `holds — ${held.by} closed the errand (${held.url})`]]) } : record,
		);
		writeHeld(env, { ...held, ends: true });
		log(`errand ${held.number} of ${held.by} has ended`);
	}

	/** Takes the worktree away once its session is gone, unless something in it is nowhere else. */
	#cleanUp(held: Held): void {
		const { env, log, git = gitRun } = this.#deps;
		try {
			const isSafe = git(held.dir, ['status', '--porcelain']) === '' && headCommit(held.dir)?.unpushed === 0;
			if (isSafe) {
				git(held.main, ['worktree', 'remove', held.dir]);
				git(held.main, ['branch', '-D', held.branch]);
			} else log(`errand ${held.number}: ${held.dir} stays, since it has work that is nowhere else`);
		} catch (error) {
			log(`errand ${held.number}: ${held.dir} stays: ${(error as Error).message}`);
		}
		forget(env, held.number);
		this.#seen.stood.delete(held.number);
	}

	/** The live sessions of the host; none while it does not answer. */
	#live(): HostAgentSession[] | undefined {
		if (this.#sessions) return this.#sessions;
		try {
			this.#sessions = this.#deps.host?.sessions();
		} catch (error) {
			this.#deps.log((error as Error).message);
		}
		return this.#sessions;
	}

	async #refuse(errand: Errand, why: string): Promise<void> {
		await this.#say(errand.number, why, errand);
		await this.#put(errand.number, 'asks');
	}

	/** Says once why an errand waits here, and looks at it again. */
	async #wait(errand: Errand, why: string): Promise<void> {
		this.#seen.again.add(errand.number);
		if (hasNews(errand, this.#me)) await this.#say(errand.number, why, errand);
	}

	async #say(number: number, text: string, { by }: { by: string }): Promise<void> {
		const { github, repository, machine } = this.#deps;
		// Named, so that GitHub tells them; the owner of the machine writes the comment and hears nothing of it.
		const name = isSamePerson(by, this.#me) ? '' : `@${by} `;
		await tell(github, repository, number, `**${machine}**: ${name}${text}`, { machine, says: 'note' });
	}

	readonly #put = (number: number, state: State): Promise<void> => putState(this.#deps.github, this.#deps.repository, number, state);
}
