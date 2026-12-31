// Which prompts the user typed (ADR 0004): the machine they typed on last is
// the one in use. A session host types prompts too (the nudge of a request
// thread, the first prompt of a worker, a result, the question of a part, the
// continue word of a Reset), and the harness gives a session what a background task or another
// session has to say as a prompt. None of these says where the user is.
// The shim asks this of each prompt, so it is one pattern over the raw payload
// of the hook, in the form that bash and JavaScript both read, and it starts no
// process. NOT PORTABLE: the field `prompt` and the tags are Claude Code's; a
// harness with other ones needs a pattern of its own.
import { join } from 'node:path';
import { machineDataDir } from './machine-paths.ts';
import { SENDER_LINE_IN_JSON } from './sender-line.ts';
import { NAMES_RESULT } from './waiting-results.ts';

/** How the prompts begin that a session host types for kalfa, or for a part of the session's work (agent-host.ts, continue-word.ts). A plain `continue` is the user's word as well, so it counts as typed, unless the sender's line stands below it. */
const BY_HOST = `kalfa (request [^ ]+|worker|worker result|orchestrator): |kalfa ${NAMES_RESULT}|booster part [^ ]+ (asks|stopped): |continue: Task `;
/** The tags of the prompts that the harness makes: a name with a dash in it, such as <task-notification> or <cross-session-message from="…">. */
const BY_HARNESS = '<[a-z]+(-[a-z]+)+[ >]';

/** The file that is as old as the last prompt that the user typed here; there only on a machine that syncs (modules/sync/sync-folder.ts makes it, and the shim touches it). */
export const typedMark = (env: NodeJS.ProcessEnv): string => join(machineDataDir(env), 'memory-shared.sync', 'typed');

/** What the raw payload of a prompt holds that nobody typed. */
export const UNTYPED_PROMPT = `"prompt": ?"([[:space:]]|\\\\n)*(${BY_HOST}|${BY_HARNESS})|${SENDER_LINE_IN_JSON}`;
