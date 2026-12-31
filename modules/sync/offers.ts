// The code that the other machines sent and that can come here (ADR 0004), and
// the command that brings one of them. Every text and document that names such
// a command has it from here, so they do not differ, and pickup-place.ts takes
// the name in it for the same code.
import { isShared } from '../../src/core/memory/homes.ts';
import { taskIdOf } from '../../src/core/task-record.ts';
import { type CodeBundle, isSameCode } from './code-bundle.ts';
import type { CodeAbout, Machines } from './machines.ts';
import { shellWord } from './shell-word.ts';

/** A bundle of another machine. */
export interface Offer {
	machine: string;
	checkout: string;
	bundle: CodeBundle;
	about?: CodeAbout;
}

/** The bundles that the other machines sent, of the Shared projects. */
export const offersOf = (env: NodeJS.ProcessEnv, { others }: Machines): Offer[] =>
	others.flatMap(({ name, code = [] }) => code.flatMap(({ checkout, bundle, about }) => (bundle && isShared(env, bundle.project) ? [{ machine: name, checkout, bundle, ...(about && { about }) }] : [])));

/** The offers of `among` that no machine went on from: the newest of each line of work. */
export const newestOf = (among: readonly Offer[]): Offer[] => among.filter(({ machine, bundle }) => !among.some((other) => other.bundle.from?.machine === machine && isSameCode(other.bundle.from, bundle)));

/** Whether `name` is the branch of the code, its Task, or the Task that the branch would have. */
export const isNamed = ({ branch, task }: Pick<CodeBundle, 'task'> & { branch?: string }, name: string): boolean => [branch, task, branch && taskIdOf(branch)].includes(name);

/** The command that brings just this code, among all the `offers`. For a person it has the project only where another one has the name too; `anywhere`: it means the same in every folder. */
export function pickupCommand({ machine, bundle: { project, branch } }: Pick<Offer, 'machine' | 'bundle'>, offers: readonly Offer[], { anywhere = false } = {}): string {
	const isElsewhere = offers.some(({ bundle }) => bundle.project !== project && isNamed(bundle, branch));
	const isOnTwo = offers.some((other) => other.machine !== machine && other.bundle.project === project && other.bundle.branch === branch);
	return ['kalfa', 'sync', 'pickup', branch, ...(anywhere || isElsewhere ? ['--project', project] : []), ...(isOnTwo ? ['--from', machine] : [])].map(shellWord).join(' ');
}
