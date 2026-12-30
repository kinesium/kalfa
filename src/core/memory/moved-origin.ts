// A repository whose origin changed has another key, and its memory is still
// under the old one. Nothing here can tell a repository with a new address from
// a fork, or from another repository in the same folder, so kalfa asks at each
// session start and moves nothing by itself: `kalfa memory move` is the user's
// answer. It takes the memory, the Task Records and the Agent that owns the
// repository to the new key, or leaves them where they are.
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { daysIn, daysText, layerDaysDir } from '../active-days.ts';
import { readRegistry, registryPath, registryWithStore } from '../agents.ts';
import { KalfaError } from '../errors.ts';
import { filesBelow } from '../files-below.ts';
import { earlierKeys, foldersOfProject, forgetKey } from '../known-folders.ts';
import { mainCheckout } from '../private-dir.ts';
import { allPlaces, checkOwnLayer, readPlace, writePlace } from '../task-store.ts';
import { commitHome, isCopied, isUnfinishedNote, projectKey, projectLayerOfKey } from './home.ts';
import { allHomes, homeOfKey, withEveryHomeLocked } from './homes.ts';

const filesOf = (home: string, key: string): string[] => filesBelow(projectLayerOfKey(home, key).dir).filter((file) => !isUnfinishedNote(file));

/** The homes that hold memory of the project `key`, whatever the sync list says of it now. */
const homesWithMemory = (env: NodeJS.ProcessEnv, key: string): string[] => allHomes(env).filter((home) => filesOf(home, key).length > 0);

/** The earlier keys of the repository at `root` that still have memory. */
const keysWithMemory = (env: NodeJS.ProcessEnv, root: string): string[] => earlierKeys(env, root).filter((key) => homesWithMemory(env, key).length > 0);

const IN_TWO_HOMES = 'the sync list puts the two in different Memory homes. Change sync-list: in the machine settings so that it shares both of them or neither';

/** What to ask the user about the memory under each earlier key of the repository at `root`. */
export function originQuestions(env: NodeJS.ProcessEnv, root: string): string[] {
	const to = projectKey(root);
	const keys = keysWithMemory(env, root);
	return keys.map((from) => {
		const command = `kalfa memory move${keys.length > 1 ? ` ${from}` : ''}`;
		const stands = `kalfa: by its origin this repository is ${to} now, and its memory is still under ${from}`;
		if (!homesWithMemory(env, from).includes(homeOfKey(env, to))) return `${stands}. It cannot move yet: ${IN_TWO_HOMES}, then run ${command}. To leave it there: ${command} --leave`;
		return `${stands}. If this is the same repository at a new address, run ${command}. If it is a fork or another repository, run ${command} --leave. A clone that keeps the old origin does not see what moved`;
	});
}

/** Finds the Task Records again after the move that another machine made: nothing is under the key where this checkout looks for them, and there is memory under its present one. */
export function followMovedTasks(env: NodeJS.ProcessEnv, root: string): void {
	const [main, to] = [mainCheckout(root), projectKey(root)];
	const isMoved = () => {
		const from = readPlace(env, main)?.key;
		return from !== undefined && from !== to && !homesWithMemory(env, from).length && filesOf(homeOfKey(env, to), to).length > 0;
	};
	if (isMoved()) withEveryHomeLocked(env, () => (isMoved() ? placeTasks(env, main, to) : undefined));
}

function placeTasks(env: NodeJS.ProcessEnv, main: string, key: string): void {
	checkOwnLayer(env, main, key);
	writePlace(env, { checkout: main, key, since: new Date().toISOString() });
}

/** The earlier key that the user means: the one that they name, or the only one with memory. */
function meantKey(env: NodeJS.ProcessEnv, root: string, named: string | undefined): string {
	if (named !== undefined) {
		if (named === projectKey(root)) throw new KalfaError(`${named} is the key that this repository has now; name the one that it had before`);
		if (!homesWithMemory(env, named).length) throw new KalfaError(`there is no memory under ${named}`);
		return named;
	}
	const [only, ...more] = keysWithMemory(env, root);
	if (!only) throw new KalfaError('no memory is under an earlier origin of this repository that kalfa knows of; name its key, such as github.com/owner/repo');
	if (more.length) throw new KalfaError(`memory is under more than one earlier origin of this repository; name one of ${[only, ...more].join(', ')}`);
	return only;
}

export interface OriginMove {
	from: string;
	to: string;
	/** How many files it is about. */
	files: number;
}

interface Plan {
	home: string;
	/** What goes to the new key, by its path in the layer. */
	fresh: string[];
	/** What the new key has with the same text. */
	same: string[];
	/** The session days of a machine under both keys, which become one file. */
	days: string[];
}

/** The checkouts of this machine that still count on the memory under `from`. */
function othersAt(env: NodeJS.ProcessEnv, main: string, from: string, to: string): string[] {
	const placed = allPlaces(env).filter(({ key, checkout }) => key === from && existsSync(checkout) && projectKey(checkout) !== to);
	return [...new Set([...foldersOfProject(env, from), ...placed.map(({ checkout }) => checkout)])].filter((checkout) => checkout !== main);
}

function planOf(env: NodeJS.ProcessEnv, main: string, from: string, to: string): Plan {
	const home = homeOfKey(env, to);
	if (!homesWithMemory(env, from).includes(home)) throw new KalfaError(`the memory of ${from} cannot move to ${to}: ${IN_TWO_HOMES}`);
	const others = othersAt(env, main, from, to);
	if (others.length) throw new KalfaError(`nothing was moved: ${others.join(', ')} still ${others.length > 1 ? 'have' : 'has'} the memory of ${from} and would lose it. Change the origin there too, or leave the memory where it is with --leave`);
	checkOwnLayer(env, main, to);
	const [old, now] = [projectLayerOfKey(home, from), projectLayerOfKey(home, to)];
	const plan: Plan = { home, fresh: [], same: [], days: [] };
	const clash: string[] = [];
	for (const file of filesOf(home, from)) {
		const [path, there] = [join(old.dir, file), join(now.dir, file)];
		if (!existsSync(there)) plan.fresh.push(file);
		else if (isCopied(path, there)) plan.same.push(file);
		else if (dirname(path) === layerDaysDir(old)) plan.days.push(file);
		else clash.push(file);
	}
	if (clash.length) throw new KalfaError(`nothing was moved: ${now.dir} already has another text of ${clash.join(', ')}; rename the file of one of the two first`);
	return plan;
}

/** Takes the memory of an earlier key of the repository at `root` to the key that it has now, in one commit. */
export function moveMemory(env: NodeJS.ProcessEnv, root: string, named: string | undefined, isTrial: boolean): OriginMove {
	return withEveryHomeLocked(env, () => {
		const [main, from, to] = [mainCheckout(root), meantKey(env, root, named), projectKey(root)];
		const { home, fresh, same, days } = planOf(env, main, from, to);
		const move: OriginMove = { from, to, files: fresh.length + same.length + days.length };
		if (isTrial) return move;
		const pathsOf = (file: string) => ({ path: join(projectLayerOfKey(home, from).dir, file), to: join(projectLayerOfKey(home, to).dir, file) });
		const joined = days.map(pathsOf).map(({ path, to: there }) => ({ path: there, text: daysText([...daysIn(path), ...daysIn(there)]) }));
		const isOwned = readRegistry(home).some(({ store }) => store === from);
		commitHome(
			home,
			{
				copy: fresh.map(pathsOf).map(({ path, to: there }) => ({ path: there, from: path })),
				moved: fresh.map(pathsOf),
				remove: [...same, ...days].map((file) => pathsOf(file).path),
				write: [...joined, ...(isOwned ? [{ path: registryPath(home), text: registryWithStore(home, from, to) }] : [])],
			},
			`the memory of ${from} moved to ${to}`,
		);
		for (const { checkout } of allPlaces(env).filter(({ key }) => key === from)) if (existsSync(checkout) && projectKey(checkout) === to) placeTasks(env, checkout, to);
		return move;
	});
}

/** Leaves the memory of an earlier key where it is: this repository begins with its own, and is not asked again. */
export function leaveMemory(env: NodeJS.ProcessEnv, root: string, named: string | undefined, isTrial: boolean): OriginMove {
	return withEveryHomeLocked(env, () => {
		const [main, from, to] = [mainCheckout(root), meantKey(env, root, named), projectKey(root)];
		const files = homesWithMemory(env, from).reduce((sum, home) => sum + filesOf(home, from).length, 0);
		if (!isTrial) {
			if (readPlace(env, main)?.key === from) placeTasks(env, main, to);
			forgetKey(env, root, from);
		}
		return { from, to, files };
	});
}
