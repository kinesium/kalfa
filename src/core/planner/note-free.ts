// The end of a card whose work was taken back (ADR 0006): the close of the Task
// that did it takes the Task and the mark off the Note, so the card is in the
// inbox as one that nobody has begun. The Operator's words stay. A Note that
// they closed meanwhile keeps its Task, since that says what it was closed for.
import { KalfaError } from '../errors.ts';
import { placeOf } from '../memory/homes.ts';
import { notesOfTask } from '../mode-in-work.ts';
import { applyChanges } from './note-store.ts';

/** Frees the Notes in the inbox that name the Task `id` of the project `key`; gives their ids. */
export function freeNotes(id: string, key: string, env: NodeJS.ProcessEnv): string[] {
	const here = placeOf(env, key);
	return notesOfTask(id, key, env)
		.filter(({ value }) => value.state === 'inbox')
		.map(({ value, version, place }) => {
			const outcome = applyChanges({ env, here, operator: false, first: [place] }, [{ change: value.id, base: version, set: { task: null, mode: null } }]);
			if ('conflicts' in outcome) throw new KalfaError(`the Note ${value.id} changed in this moment, so nothing was closed; run the command again`);
			return value.id;
		});
}
