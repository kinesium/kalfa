// Which sessions of this machine work on the Tasks of a repository: a session's
// line of work names the Task that it wrote to last or switched to.
import { existsSync } from 'node:fs';
import { sessionOfTag } from '../../src/core/host-session.ts';
import { recentLines } from '../../src/core/line-of-work.ts';
import { mainCheckout } from '../../src/core/private-dir.ts';
import type { TaskJson } from './json.ts';

/** By the Task's id, the newest session first. */
export function sessionsByTask(root: string, env: NodeJS.ProcessEnv): Map<string, NonNullable<TaskJson['sessions']>> {
	const main = mainCheckout(root);
	const byTask = new Map<string, NonNullable<TaskJson['sessions']>>();
	for (const { task, session, at } of recentLines(env, Number.POSITIVE_INFINITY, ({ repo }) => existsSync(repo) && mainCheckout(repo) === main)) {
		const found = sessionOfTag(session, env);
		if (found) byTask.set(task, [...(byTask.get(task) ?? []), { host: found.host, id: found.id, at: new Date(at).toISOString() }]);
	}
	return byTask;
}
