// The documents of `kalfa agents … --json` (src/cli/json.ts has the rules of
// their number).
import type { HostSessionJson, RefusalJson } from '../../src/cli/json.ts';
import type { Agent } from '../../src/core/agents.ts';
import type { WorkKind } from '../../src/core/work-kind.ts';

/** `kalfa agents list --json`: `{ schema, registry, agents: AgentJson[], replies: ReplyKind[], starts: WorkMode[], problems: string[] }`; `registry` is the file's absolute path, `replies` are the ones that the user can give to a Task that has ended, and `starts` are the kinds of Note that the session host starts itself, from no session (StartedJson): a kalfa from before them has no such key. `starts` stands there with the Module agents off too, and a start says `module-off` then. */
export interface AgentJson {
	name: string;
	/** The project key of its Store, the one repository it owns; absent until the Agent has one. */
	store?: string;
	/** The live systems it owns. */
	systems: string[];
	/** Whether the user opened its repository to autonomous work. A kalfa from before that mode writes no such key. */
	autonomous: boolean;
}

export const agentJson = ({ name, store, systems, autonomous }: Omit<Agent, 'home'>): AgentJson => ({ name, store, systems, autonomous });

/** One message of a request thread. */
export interface RequestMessageJson {
	/** request, take, ask, reply, answer, done, drop or release. */
	verb: string;
	/** An Agent's name, or `operator`. */
	by: string;
	at: string;
	text?: string;
}

/** `kalfa agents request list --json`: `{ schema, requests: RequestJson[], problems: string[] }` (ADR 0005). */
export interface RequestJson {
	id: string;
	shortIds: { asker: string; receiver: string };
	summary: string;
	/** `agent` is `conversation` for one that a conversation asked; `session` says which one. */
	from: { agent: string; session?: HostSessionJson };
	to: string;
	/** open, taken, question, answered, done or dropped. */
	status: string;
	/** Its place in its chain of requests, 1 for the first. */
	hops: number;
	parent?: string;
	/** `operator` while it waits for the user's release. */
	waits?: 'operator';
	/** The session that took it. */
	taker?: HostSessionJson;
	/** The request sessions kalfa started for it, the last one of each side. */
	sessions?: { asker?: HostSessionJson; receiver?: HostSessionJson };
	created: string;
	nudged?: string;
	/** The last message without its text: what happened last, by whom and when. */
	last: Omit<RequestMessageJson, 'text'>;
}

/** `kalfa agents request show --json`: `{ schema, request: RequestDetailJson }`. */
export interface RequestDetailJson extends RequestJson {
	messages: RequestMessageJson[];
}

/** `kalfa agents find <short id> --json`: `{ schema, shortId, found: FoundJson[], problems: string[] }`, the open work first; more than one is a clash of two ids, and the user says which one is meant. */
export interface FoundJson {
	/** `task`: the Task that a session has as its own, which no other session gave to it. */
	kind: 'worker' | 'orchestrator' | 'task' | 'request';
	open: boolean;
	/** Absent where no Agent owns the repository. */
	agent?: string;
	project?: string;
	task?: { id: string; goal: string; status: 'open' | 'closed'; branch?: string; record: string };
	request?: { id: string; side: 'asker' | 'receiver'; summary: string; status: string; from: string; to: string };
	/** What comes next; absent for a Task whose record has no Next yet. */
	next?: string;
	/** The machine that has the work, where that is not this one. */
	elsewhere?: string;
	/** The last session known to have the work. */
	session?: FoundSessionJson;
}

export interface FoundSessionJson extends HostSessionJson {
	/** The name that the session host shows. */
	name?: string;
	role?: string;
	/** Whether its host still has it, also while its agent's program does not run. Absent where it is not known: a session on another machine, or a session host that does not answer. */
	lives?: boolean;
	/** Its agent's program does not run now: `asleep`, and a prompt wakes it, or `stopped`, and only the user starts it again. */
	rests?: 'asleep' | 'stopped';
	/** What it does now; absent while it rests. */
	state?: 'idle' | 'working' | 'asking';
}

/** `kalfa agents add --json`, `kalfa agents change --json` and `kalfa agents remove --json`, the same with `--dry-run`. A refusal is a RefusalJson. */
export interface AgentChangeJson {
	action: 'add' | 'change' | 'remove';
	/** Whether the change was written: never with `--dry-run`, and not when `change` found what was asked for. */
	written: boolean;
	/** The Agent as it is after `add` and `change`, or was before `remove`. */
	agent: AgentJson;
	/** The absolute path of the registry that has or had it. */
	registry: string;
	/** Whether that registry goes to the user's other machines. */
	shared: boolean;
	notes: string[];
}

/** What of the unfinished code of a Task is on another machine, as this machine knows it. */
export interface CodeThereJson {
	/**
	 * `comes`: the click brings it. `none`: nothing unfinished is known there.
	 * `held`: it did not go out from there. `unknown`: it cannot be read here.
	 */
	state: 'comes' | 'none' | 'held' | 'unknown';
	/** `none`: that machine has the same code as this one, so nothing has to come; absent where that is not known, as from an older kalfa. */
	same?: true;
	/** `comes`: how many commits origin does not have; 0 with no `edits` where origin has all of it and the checkout here is behind. */
	commits?: number;
	/** `comes`: whether there are edits that are not committed. */
	edits?: boolean;
	/** `comes`: how many files these edits change; absent from a machine with an older kalfa. */
	files?: number;
	/** `comes`: how many files stay there since git does not track them. */
	untracked?: number;
	/** `comes`: how many tracked files stay there with their content, such as a large one. */
	leftOut?: number;
	/** `comes`: when that machine looked. */
	made?: string;
	/** `held` and `unknown`: why, in one line. */
	why?: string;
}

/**
 * An open Task whose session or code is on another machine (ADR 0004). `kalfa agents
 * continue --json`: `{ schema, syncs, machine, tasks: ContinueJson[], code:
 * CodeElsewhereJson[], problems: string[] }`, the last written first. It asks no
 * remote: it is as new as the last sync. A machine that does not sync has `syncs:
 * false`, no `machine`, no tasks and no code. A kalfa from before 2026-12-31 has no
 * key `code`. `problems` also names the code that cannot be read here.
 */
export interface ContinueJson {
	id: string;
	/** The project key of its repository, for `--project`. */
	project: string;
	/** The Agent that owns the repository; absent when none does. */
	agent?: string;
	/** The role of the session that goes on with it. */
	role: 'worker' | 'orchestrator';
	goal: string;
	doneWhen?: string;
	kind?: WorkKind;
	branch?: string;
	/** The first line of its Next. */
	next?: string;
	updated: string;
	/** The absolute path of the main checkout here; absent where the session host has none. */
	folder?: string;
	/** The orchestrator's Task that lists it as a part. */
	partOf?: string;
	from: {
		machine: string;
		/** As in MachineJson. */
		synced?: string;
		said?: string;
		/** Whether a session was in work on it there then; absent when it is not known. */
		inWork?: boolean;
		/** That session, and what it did then; no `state` where that is not known, as from an older kalfa. */
		session?: HostSessionJson & { state?: 'idle' | 'working' | 'asking' };
	};
	/** Absent for a Task with no branch. */
	code?: CodeThereJson;
	/** The session here that had the Task before and goes on with it; absent when a new one starts. */
	session?: HostSessionJson & { state?: 'idle' | 'working' | 'asking' };
	/** What would refuse the click now, as far as it is known without the remote. */
	refused?: RefusalJson;
}

/**
 * Unfinished code on another machine that is not here and that no entry of `tasks`
 * shows, such as edits by hand. With `tasks` it is all of it, so it can also be a
 * second code of an open Task.
 */
export interface CodeElsewhereJson {
	/** The project key of its repository. */
	project: string;
	/** Absent on no branch, which only `held` code can be. */
	branch?: string;
	/** As in ContinueJson. */
	folder?: string;
	from: Pick<ContinueJson['from'], 'machine' | 'synced' | 'said'>;
	/** `comes` or `held`. */
	code: CodeThereJson;
	/** What brings just this code, from any folder; it is run as it stands. Absent where nothing can come. */
	command?: string;
	/** What would refuse that command now, as far as it is known without the remote; the reason is a ContinueReason. */
	refused?: RefusalJson;
}

/** `kalfa agents continue <task> --json`: `{ schema, ...ContinuedJson }`. A refusal has the exit code 1: `{ schema, action, refused: RefusalJson }`; nothing is half done then, and the same command goes on. */
export interface ContinuedJson {
	action: 'continue';
	task: string;
	project: string;
	agent: string;
	role: 'worker' | 'orchestrator';
	/** The machine it was on; absent with `here`. */
	from?: string;
	/** `started`: a new session. `went-on`: the open session of before, which got the code and a prompt. `here`: a session here has it already, so nothing was done. */
	how: 'started' | 'went-on' | 'here';
	session: HostSessionJson;
	/** The absolute path of the checkout it works in. */
	dir: string;
	branch?: string;
	/** Only when code came. */
	code?: {
		commits: number;
		edits: boolean;
		files?: number;
		untracked: number;
		leftOut: number;
		/** The ref that has what the checkout here had before. */
		kept?: string;
	};
	/** What the user should know, each in one line. */
	notes: string[];
}

/**
 * `kalfa agents worker --note <id> --json` and `kalfa agents orchestrator --note <id> --json`:
 * `{ schema, ...StartedJson }`. A refusal has the exit code 1: `{ schema, action, refused:
 * RefusalJson }`, with a StartReason. The same command runs again after a start that was cut off,
 * and goes on with the same Task.
 */
export interface StartedJson {
	action: 'start';
	note: string;
	task: string;
	shortId: string;
	/** The project key of its repository. */
	project: string;
	agent: string;
	role: 'worker' | 'orchestrator';
	/** `started`: a session was started now, for a new Task or for one that an earlier run made. `here`: its session lives already, so nothing was done. */
	how: 'started' | 'here';
	session: HostSessionJson;
	/** The absolute path of the checkout it works in. */
	dir: string;
	/** Absent with `--name`. */
	branch?: string;
	/** What was done, each in one line, for a person. */
	notes: string[];
}

/** Why a start from a Note started nothing. */
export type StartReason =
	| 'unknown-note'
	/** A guided Note in the inbox, or one that is put off. */
	| 'not-ready'
	/** The Note is done or dropped. */
	| 'closed'
	| 'no-project'
	/** No Agent owns the repository. */
	| 'no-agent'
	/** The project is closed to autonomous work. */
	| 'project-closed'
	/** The yes was given on another machine, or a session there has the Task. */
	| 'other-machine'
	/** A marked Note with no goal, Done when or kind. */
	| 'incomplete'
	/** Its Task is open under another branch or name, or cannot be read here; `task` has the id. */
	| 'has-task'
	/** Its Task has ended, and nothing newer says to go on; `task` has the id. */
	| 'ended'
	/** The branch or the name belongs to other work. */
	| 'name-taken'
	/** It goes on from commits that are not on this machine. */
	| 'work-not-here'
	/** The repository is not in the Project list of the session host. */
	| 'not-in-booster'
	/** The Module agents is off there. */
	| 'module-off'
	/** The session host does not know the role. */
	| 'old-host'
	/** The Note changed in this moment. From here on the same command can run again later. */
	| 'changed'
	/** Another start is at work here. */
	| 'busy'
	/** The session host does not answer. */
	| 'no-host'
	/** The session host did not say that it started the session: it said no, or its answer did not come. The Task is made and tied; `task` has the id. A session can still come after that, and the same command finds it. */
	| 'not-started';

/** Why `kalfa agents add` or `kalfa agents remove` did not change the registry. */
export type AgentChangeReason = 'owned' | 'name-taken' | 'no-name' | 'no-repository' | 'no-key' | 'unknown-agent' | 'two-agents' | 'live-threads';

/** Why `kalfa agents continue` did not go on with a Task. */
export type ContinueReason =
	/** This machine does not sync. */
	| 'no-sync'
	/** The sync here waits for a person; `block` in `kalfa sync state --json` has the kind of it. */
	| 'sync-blocked'
	/** A remote did not give what is needed. */
	| 'offline'
	| 'unknown-task'
	/** The Task is in more than one project: `--project`. */
	| 'two-projects'
	| 'closed'
	/** Nothing of it is on another machine, and no session here has it. */
	| 'not-elsewhere'
	/** No Agent owns the repository. */
	| 'no-agent'
	/** The repository is not cloned here. */
	| 'no-checkout'
	/** It is cloned, and not in the Project list of booster. */
	| 'not-in-booster'
	/** booster does not answer, or does not say what its session does. */
	| 'no-host'
	/** The session here that had the Task is at work. */
	| 'at-work'
	/** That session has a question to the user open, from before the Task moved. */
	| 'asks'
	/** Another session works in the checkout that would take the code. */
	| 'checkout-in-use'
	/** The checkout here has changes that are not committed, or files in the way. */
	| 'changes-here'
	/** The branch here has commits that the other machine does not have, and that one went on too. `message` ends with the command for it on a line of its own: git's, which joins the two, or before a first click kalfa's, which brings what git needs. */
	| 'both-went-on'
	/** The code did not go out from the other machine. */
	| 'code-held'
	/** The memory, or what the other machine says, needs a newer kalfa here. */
	| 'old-kalfa'
	/** More than one checkout has unfinished code of it. */
	| 'code-on-two'
	/** Another run is at work, or the other machine sent something at this moment. */
	| 'busy'
	/** The session host did not start the session, or did not take the prompt. */
	| 'not-started';
