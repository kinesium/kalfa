// The documents of `kalfa sync … --json` (src/cli/json.ts has the rules of their
// number).

/** A session in work on one of the user's machines. */
export interface WorkSessionJson {
	role: 'worker' | 'request' | 'orchestrator';
	host: string;
	/** The host's id of the session, on its own machine. */
	id: string;
	/** The project key of the repository it works in. */
	project: string;
	/** The Task of a worker or an orchestrator. */
	task?: string;
	/** The request threads of a request session. */
	threads?: string[];
}

/**
 * `kalfa sync machines --json`: `{ schema, syncs, machines: MachineJson[], problems: string[] }`,
 * this machine first. One of them is in use: the machine where the user typed
 * last (ADR 0004). On a machine that does not sync it is this one alone.
 */
export interface MachineJson {
	name: string;
	/** Whether it is this machine. */
	here: boolean;
	'in-use': boolean;
	/** When its Shared home was last in step with the remote. */
	synced?: string;
	/** When the user last typed a prompt there. */
	prompt?: string;
	/** When another machine last said this of itself, by its own clock. */
	said?: string;
	/** The sessions in work there, those of a Local project left out; absent when they are not known. */
	sessions?: WorkSessionJson[];
	/** Why what the machine says cannot be read here. */
	problem?: string;
	/** Another machine whose kalfa cannot read a Shared home of this format: it takes nothing in before it is updated. */
	'old-kalfa'?: true;
}

/**
 * `kalfa sync run --json` and `kalfa sync state --json`: `{ schema, ...SyncStateJson }`,
 * how the sync of this machine stands (ADR 0004). `state` reads this machine's own
 * files and asks no remote. The exit code is 0 whenever the document is printed,
 * also when a person has to act; a wrong command line has none and exits 2.
 */
export interface SyncStateJson {
	/** False on a machine that does not sync, and then there is nothing else. */
	syncs: boolean;
	/**
	 * `in-step`: the last sync came to its end and nothing waits here. `waiting`:
	 * something does, and the next one goes on with it. `offline`: the remote did
	 * not answer or did not take it, and the next one tries again. `blocked`: a
	 * person has to act (`block`).
	 */
	state?: 'in-step' | 'waiting' | 'offline' | 'blocked';
	block?: SyncBlockJson;
	/** With `waiting` and `offline`: why the last sync did not come to its end, as a line. */
	reason?: string;
	/** Whether another process is at a sync now; what `run` was asked for then waits for the next one. */
	busy?: boolean;
	/** When a sync last did all it was to do, last asked the remote, and last had all of the remote here. */
	synced?: string;
	tried?: string;
	taken?: string;
	/** The commits that the remote has not yet; as the last document had it when the time of a run was over. */
	waiting?: number;
	/**
	 * The checkouts here whose unfinished code does not go to the other machines,
	 * whatever `state` says. It is as new as the last look at each one: a run that
	 * reaches the remote looks again at those in the list, and one with `--code` at
	 * every checkout.
	 */
	'code-held'?: CodeHeldJson[];
	/** The names of the other machines whose kalfa is too old for this Shared home; as `waiting` when the time was over. */
	'old-kalfa-on'?: string[];
	/** Only after `run`: the paths in the Shared home that it changed, and the commits it sent. */
	changed?: string[];
	sent?: number;
}

export interface CodeHeldJson {
	/** The project by its key, and the root of the checkout. */
	project: string;
	path: string;
	branch?: string;
	/** The open Task on that branch. */
	task?: string;
	/** Why it stays, as a line; of a secret the file and the rule, never the text. */
	reason: string;
}

/** What waits for a person. A new kind can come, so a reader takes one that it does not know as `other`. */
export interface SyncBlockJson {
	/**
	 * `old-kalfa`: the Shared home has a newer format than the kalfa here knows.
	 * `merge`: two texts have to be joined. `secret`: the scan found something in
	 * what waits. `file`: a file here cannot be read. `remote`: the remote is not
	 * private, is not there, or refuses the key or the push. `name`: two machines
	 * have one name. `settings`: the settings or the Shared home are not right.
	 */
	kind: 'old-kalfa' | 'merge' | 'secret' | 'file' | 'remote' | 'name' | 'settings' | 'other';
	reason: string;
	/** What a person does about it, where the reason does not say so. */
	'way-out'?: string;
	/** When it began. The same kind with the same files is one block, over syncs that did not reach the remote too. */
	since: string;
	/** For `merge`, `secret` and `file`: the paths in the Shared home; none where it is no file. */
	files?: string[];
}
