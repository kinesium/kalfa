// The unfinished code of the other machines that no entry of the Tasks shows, for
// the list of `kalfa agents continue` (ADR 0004): code edited by hand, that of a
// closed Task, and more than one code of the same Task. With the entries of the
// Tasks it is all that is there and not here.
import { Refusal } from '../../src/cli/refusal.ts';
import { projectKey } from '../../src/core/memory/home.ts';
import { knownCheckouts } from '../../src/core/task-checkouts.ts';
import { bothWentOn, chooseOffer, type CodeThere, type Offer, pickupCommand, placeFor } from '../sync/api.ts';
import { type AwayWork, comesJson, heldJson, orRefused, refusalOf, type View } from './continue-look.ts';
import type { CodeElsewhereJson } from './json.ts';

/** Refuses what the command of the offer would refuse now, in the same words, as far as that is known without the remote. */
function checkCommand(offer: Offer, command: string, view: View, now: Date): void {
	const { machine, bundle: { project, branch } } = offer;
	const { env, sent, hostOf } = view;
	const isOfCommand = (other: Offer) => other.machine === machine && other.bundle.project === project;
	chooseOffer(sent.filter(isOfCommand), { name: branch, now, none: () => `${machine} has no unfinished code of ${branch} any more` });
	const { value: folder, refused: silent } = orRefused(() => view.folderOf(project));
	const mains = knownCheckouts(env, folder ? [folder] : []);
	// The host can know a clone that nothing else here names.
	if (silent && !mains.some((main) => projectKey(main) === project)) throw new Refusal(silent.reason, silent.message);
	const { main } = placeFor(offer, { env, mains, hostOf });
	const stop = bothWentOn(main, offer.bundle, offer, command);
	if (stop) throw refusalOf(stop);
}

function offerJson(offer: Offer, view: View, now: Date): Pick<CodeElsewhereJson, 'code' | 'command' | 'refused'> {
	const command = pickupCommand(offer, view.sent, { anywhere: true });
	return { code: comesJson(offer), command, refused: orRefused(() => checkCommand(offer, command, view, now)).refused };
}

/** The newest first; code that did not go out says no time and comes last. */
export function codeWithoutTask(away: readonly AwayWork[], view: View, now: Date): CodeElsewhereJson[] {
	const isShown = ({ machine, checkout }: CodeThere) => away.some(({ shown }) => shown?.machine === machine && shown.checkout === checkout);
	return view.news
		.filter((found) => !isShown(found))
		.flatMap((found): CodeElsewhereJson[] => {
			const { machine, checkout, bundle, held, about } = found;
			const of = bundle ?? held;
			const offer = bundle && { machine, checkout, bundle, about };
			if (!of || (offer && view.isJoined(offer))) return [];
			const said = view.machines.others.find(({ name }) => name === machine);
			return [{
				project: of.project,
				branch: of.branch,
				folder: orRefused(() => view.folderOf(of.project)).value,
				from: { machine, synced: said?.state?.synced, said: said?.at },
				...(offer ? offerJson(offer, view, now) : { code: heldJson(found) }),
			}];
		})
		.sort((a, b) => (b.code.made ?? '').localeCompare(a.code.made ?? ''));
}
