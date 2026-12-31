// The branches of the open Tasks against the ones of this machine (ADR 0004):
// the Task Record of a Shared project travels and its code does not, so a Task
// can be open here whose branch only another machine has, or one whose code
// only this machine has.
import type { CodeElsewhere } from './home-sync.ts';
import { isShared } from './memory/homes.ts';
import { projectKey } from './memory/home.ts';
import { branchesOf, changedFiles, checkoutsByBranch, unpushedOn } from './git.ts';
import { taskBranches, type TaskRecord } from './task-record.ts';

/** What to say of the branch of each Task of `records` that is open and has none here, by the Task's id. Only in a Shared project, since the records of any other are written on this machine alone. `code`: the unfinished code that the other machines sent. */
export function missingBranches(records: readonly TaskRecord[], root: string, env: NodeJS.ProcessEnv, code: readonly CodeElsewhere[] = []): Map<string, string> {
	const open = records.filter(({ header }) => header.status === 'open' && taskBranches(header).length);
	const key = projectKey(root);
	if (!open.length || !isShared(env, key)) return new Map();
	const { here, origin } = branchesOf(root);
	const sent = (branch: string): string => {
		const on = code.filter((found) => found.project === key && found.branch === branch);
		return on.length ? `; its unfinished code is on ${on.map(({ machine }) => machine).join(' and ')}: ${on.map(({ command }) => command).join(' or ')}` : '';
	};
	return new Map(
		open.flatMap(({ id, header }) => {
			const missing = taskBranches(header).filter((branch) => !here.has(branch));
			const said = missing.map((branch) => `the branch ${branch} is ${origin.has(branch) ? 'on origin and not on this machine' : 'not on this machine, nor on origin as of the last fetch'}${sent(branch)}`);
			return said.length ? [[id, said.join('; ')] as const] : [];
		}),
	);
}

/** An open Task with code that is on this machine alone. */
export interface UnfinishedTask {
	id: string;
	branch: string;
	/** The commits of its branch that no remote has. */
	commits: number;
	/** The changed and new files of the checkout on its branch, and where that is. */
	files: number;
	path?: string;
}

/** The open Tasks of `records` with code that only the repository at `root` has. */
export function unfinishedTasks(records: readonly TaskRecord[], root: string): UnfinishedTask[] {
	const { here } = branchesOf(root);
	const checkouts = checkoutsByBranch(root);
	return records.flatMap(({ id, header }) =>
		(header.status === 'open' ? taskBranches(header) : []).flatMap((branch) => {
			if (!here.has(branch)) return [];
			const path = checkouts.get(branch);
			const task = { id, branch, commits: unpushedOn(root, branch), files: path ? changedFiles(path) : 0, path };
			return task.commits || task.files ? [task] : [];
		}),
	);
}
