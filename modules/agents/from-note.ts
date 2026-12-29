// The start of an autonomous Task from the Note that the Operator marked
// (`--note`, ADR 0005 and 0006). The goal, the finish line, the kind and the mode
// come from the Note, so an agent gives none of the Operator's yes itself. The
// Note is tied to the Task in the step that makes the Task, under the lock of its
// home, so two starts at once make one Task and a mark that was taken back
// meanwhile starts nothing. The Note stays in the inbox: its `task` says that it
// has begun.
import { type Agent, closedToAutonomous, readRegistry } from '../../src/core/agents.ts';
import { KalfaError } from '../../src/core/errors.ts';
import { withHomeLock } from '../../src/core/memory/home-lock.ts';
import { homeOfKey, type Place } from '../../src/core/memory/homes.ts';
import { thisMachine } from '../../src/core/machine-name.ts';
import { isClosed, type Note } from '../../src/core/planner/note.ts';
import { type Kept, projectOf, scanNotes } from '../../src/core/planner/note-files.ts';
import { everyPlace } from '../../src/core/planner/note-places.ts';
import { applyChanges } from '../../src/core/planner/note-store.ts';
import { readRecord } from '../../src/core/task-store.ts';
import { AUTONOMOUS } from '../../src/core/work-mode.ts';
import type { Card, Work } from './start.ts';

interface Reader {
	agent: Agent;
	env: NodeJS.ProcessEnv;
	/** Where the session that starts the work stands between the Memory homes. */
	place: Place;
}

function noteOf(id: string, { agent, env, place }: Reader): Kept<Note> {
	const { notes, faults } = scanNotes(everyPlace(env, place));
	const fault = faults.find((one) => one.id === id);
	if (fault) throw new KalfaError(`${id} cannot be read: ${fault.why}`);
	const found = notes.filter(({ value }) => value.id === id);
	const [note, another] = found.length > 1 ? found.filter((one) => projectOf(one) === agent.store) : found;
	if (!note || another) throw new KalfaError(`${another ? `${id} is in several places` : `no Note ${id}`} here (kalfa planner note list --all)`);
	return note;
}

/** Why no session starts on the Note now, whatever Task it is to become; none when one may. */
function refusedNote(kept: Kept<Note>, { agent, env }: Reader): string | undefined {
	const { mode, state } = kept.value;
	const key = projectOf(kept);
	const here = thisMachine(env);
	if (!mode) return 'it is not marked as autonomous, which the Operator alone does; guided work starts with a goal and --done-when';
	if (isClosed(state)) return `only a Note in the inbox starts, and this one is ${state}`;
	if (key === undefined || key !== agent.store) return `it is of ${key ?? 'no project'}, and a session of Agent ${agent.name} starts the work of ${agent.store ?? 'its own repository'} alone`;
	const closed = closedToAutonomous(readRegistry(homeOfKey(env, key)), key);
	if (closed) return closed;
	if (mode.machine !== undefined && mode.machine !== here) return `it was marked on ${mode.machine}, which is the machine that starts it; to start it on ${here ?? 'this one'}, the Operator marks it here`;
	return undefined;
}

/** Why the Note does not become the Task `task` of the repository at `main`. Only a start that the session host refused leaves an open Task of its own to go on with. */
function refusedTask({ value: { task } }: Kept<Note>, main: string, id: string, env: NodeJS.ProcessEnv): string | undefined {
	const record = readRecord(main, id, env);
	if (!task) return record && `Task '${id}' exists and is of other work; give another --branch or --name`;
	const isOwn = task.id === id && task.key === undefined && (!record || (record.header.status === 'open' && record.header.mode === AUTONOMOUS));
	return isOwn ? undefined : `it has a Task already: ${task.id}${task.key ? ` (${task.key})` : ''}`;
}

const onOneLine = (text = ''): string => text.replace(/\s+/g, ' ').trim();

/** The work in the Note; refused when a part of it is not written yet. */
function workIn({ id, goal, doneWhen, kind }: Note): Work & Required<Pick<Work, 'kind'>> {
	const missing = [...(goal ? [] : ['a goal']), ...(doneWhen ? [] : ['a Done when']), ...(kind ? [] : ['a kind of work'])];
	if (!kind || missing.length) throw new KalfaError(`${id}: it cannot start before it has ${missing.join(' and ')} (kalfa planner note change ${id})`);
	return { goal: onOneLine(goal), doneWhen: onOneLine(doneWhen), kind, mode: AUTONOMOUS };
}

/** The work of the Note `id` for a session of `agent`; refused, with nothing started, when the Note may not start one. */
export function workOfNote(id: string, reader: Reader): Work {
	const { env, place } = reader;
	const refuse = (why: string | undefined): void => {
		if (why) throw new KalfaError(`${id}: ${why}`);
	};
	const read = (): Kept<Note> => {
		const kept = noteOf(id, reader);
		refuse(refusedNote(kept, reader));
		return kept;
	};
	const seen = read();
	const card: Card = {
		id,
		check: (main, task) => refuse(refusedTask(read(), main, task, env)),
		claim: (main, task, make) =>
			withHomeLock(seen.place.home, () => {
				const kept = read();
				refuse(refusedTask(kept, main, task, env));
				if (kept.value.mode!.changed !== seen.value.mode!.changed) refuse('it changed while its session was made ready, so nothing was started; run the command again when it may start');
				if (!kept.value.task) {
					const outcome = applyChanges({ env, here: place, operator: false, first: [kept.place] }, [{ change: id, base: kept.version, set: { task: { id: task } } }]);
					if ('conflicts' in outcome) refuse('it changed in this moment, so nothing was started; run the command again');
				}
				return make();
			}),
	};
	return { ...workIn(seen.value), card };
}
