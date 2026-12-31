// Which code `kalfa sync pickup` takes for a name, and the checkout here that
// it goes to (ADR 0004). A list that offers the command asks the same, so it
// says beforehand what would refuse it. All of it is known without the remote.
import { existsSync } from 'node:fs';
import { Refusal } from '../../src/cli/refusal.ts';
import type { HostAgentSession, HostOf } from '../../src/core/agent-host.ts';
import { KalfaError } from '../../src/core/errors.ts';
import { checkoutsOf } from '../../src/core/git.ts';
import { hostSessionOf } from '../../src/core/host-session.ts';
import { projectKey } from '../../src/core/memory/home.ts';
import { ago } from '../../src/core/recap.ts';
import { repoRootOf } from '../../src/core/project.ts';
import { samePath } from '../../src/core/same-path.ts';
import { isFinished } from '../agents/api.ts';
import { isNamed, newestOf, type Offer } from './offers.ts';

const offerWords = ({ machine, bundle }: Offer, now: Date): string => `${machine} (as of ${ago(new Date(bundle.made), now)})`;

export interface Choice {
	/** A Task or a branch. */
	name: string;
	/** The project around the command, which comes first. */
	around?: string;
	now: Date;
	/** What to say when there is none. */
	none: () => string;
}

/**
 * The one offer that the name means: a branch before a Task, and never one that
 * another machine went on from. More than one left is the user's choice.
 */
export function chooseOffer(offers: readonly Offer[], { name, around, now, none }: Choice): Offer {
	const meant = offers.filter(({ bundle }) => isNamed(bundle, name));
	const here = meant.filter(({ bundle }) => bundle.project === around);
	const among = here.length ? here : meant;
	const exact = among.filter(({ bundle }) => bundle.branch === name);
	const left = newestOf(exact.length ? exact : among);
	const [first, second] = left;
	if (!first) throw new KalfaError(none());
	if (!second) return first;
	const projects = new Set(left.map(({ bundle }) => bundle.project));
	if (projects.size > 1) throw new Refusal('two-projects', `'${name}' is in more than one project: ${[...projects].join(', ')}; name one with --project <key>, or run the command in a checkout of the one you mean`);
	const machines = new Set(left.map(({ machine }) => machine));
	if (machines.size > 1) throw new Refusal('code-on-two', `more than one machine has unfinished code of '${name}': ${left.map((offer) => offerWords(offer, now)).join(', ')}; choose one with --from <machine>`);
	const branches = [...new Set(left.map(({ bundle }) => bundle.branch))];
	const wayOut = branches.length > 1 ? `: ${branches.join(', ')}; give the branch, or push the work there` : `, each on the branch ${branches[0]}; push the work there, or keep it in one of them`;
	throw new Refusal('code-on-two', `${first.machine} has unfinished code of '${name}' in more than one checkout${wayOut}`);
}

/** The main checkout here that takes the code: the one whose repository has the branch checked out, else the first one. */
function mainFor({ bundle }: Offer, mains: readonly string[]): string {
	const own = mains.filter((main) => projectKey(main) === bundle.project);
	const main = own.find((root) => checkoutsOf(root).some(({ branch }) => branch === bundle.branch)) ?? own[0];
	if (!main) throw new Refusal('no-checkout', `no checkout of ${bundle.project} is known on this machine: clone it, then run this command in it`);
	return main;
}

/** Refuses a checkout that a session works in: its files would change under it. The session that runs the command knows of it, and one that is finished works there no more. */
function checkSessions(env: NodeJS.ProcessEnv, path: string, hostOf: HostOf): void {
	const host = hostOf(env);
	if (!host) return;
	let sessions: HostAgentSession[];
	try {
		sessions = host.sessions();
	} catch (error) {
		if (!(error instanceof KalfaError)) throw error;
		throw new Refusal('no-host', `whether a session works in ${path} is not known, so nothing was changed there: ${error.message}`);
	}
	const own = hostSessionOf(env)?.id;
	const busy = sessions.filter((session) => session.id !== own && !session.shell && samePath(repoRootOf(session.dir) ?? session.dir, path) && !isFinished(session, host, env));
	if (busy.length) throw new Refusal('checkout-in-use', `${busy.map(({ id, role }) => `${host.name} session ${id}${role ? ` (${role})` : ''}`).join(' and ')} ${busy.length === 1 ? 'works' : 'work'} in ${path}, so nothing was changed there; ${busy.length === 1 ? 'end it first, or run the command in it' : 'end them first'}`);
}

/** Where the code goes: the repository here, and its checkout that is on the branch already, when there is one. */
export function placeFor(offer: Offer, { env, mains, hostOf }: { env: NodeJS.ProcessEnv; mains: readonly string[]; hostOf: HostOf }): { main: string; path?: string } {
	const main = mainFor(offer, mains);
	const path = checkoutsOf(main).find((checkout) => checkout.branch === offer.bundle.branch && existsSync(checkout.path))?.path;
	if (!path) return { main };
	checkSessions(env, path, hostOf);
	return { main, path };
}
