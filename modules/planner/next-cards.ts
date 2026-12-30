// The next steps of a Task that closes, as cards (ADR 0006): the agent writes
// each as a Note first, and the close names them (`--next-card`), so whoever
// shows the close shows work that the user can start with one move. Each is
// whole enough to start as it is, since nobody asks the closed session again. It
// can be a Note of any project that the session reads: the next step can be the
// work of another Agent.
import { KalfaError } from '../../src/core/errors.ts';
import { sessionContext } from '../../src/core/memory/session-layers.ts';
import { isClosed, type Note } from '../../src/core/planner/note.ts';
import { projectOf, scanNotes } from '../../src/core/planner/note-files.ts';
import { everyPlace } from '../../src/core/planner/note-places.ts';
import type { Project } from '../../src/core/project.ts';

/** What stands in the way of the Note as a next step; none where nothing does. */
function lackOf({ id, state, task, goal, doneWhen, kind }: Note): string | undefined {
	if (isClosed(state)) return `it is ${state}, and a next step is still to be done`;
	if (task) return `it has a Task already: ${task.id}`;
	const missing = [...(goal ? [] : ['a goal']), ...(doneWhen ? [] : ['a Done when']), ...(kind ? [] : ['a kind of work'])];
	return missing.length ? `it has no ${missing.map((part) => part.replace(/^a /, '')).join(', no ')} (kalfa planner note change ${id})` : undefined;
}

/** The Notes that the close of a Task in `project` names as its next steps, each once; refused with what each one lacks. */
export function nextCards(given: readonly string[], project: Project, env: NodeJS.ProcessEnv): string[] {
	const ids = [...new Set(given.map((id) => id.trim()))];
	if (!ids.length) return ids;
	const { place, key } = sessionContext(env, project);
	const { notes, faults } = scanNotes(everyPlace(env, place));
	const refusalOf = (id: string): string | undefined => {
		const fault = faults.find((one) => one.id === id);
		if (fault) return `it cannot be read: ${fault.why}`;
		const found = notes.filter(({ value }) => value.id === id);
		const [note, another] = found.length > 1 ? found.filter((one) => projectOf(one) === key) : found;
		if (another || (!note && found.length)) return 'it is in several places';
		return note ? lackOf(note.value) : 'no Note has this id here (kalfa planner note list --all)';
	};
	const refused = ids.flatMap((id) => {
		const why = refusalOf(id);
		return why ? [`--next-card ${id}: ${why}`] : [];
	});
	if (refused.length) throw new KalfaError([...refused, 'The Task stays open: write the next step as a Note with a goal, a Done when and a kind, then close again'].join('\n'));
	return ids;
}
