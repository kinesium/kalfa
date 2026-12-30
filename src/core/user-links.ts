// The skills and the rules in a harness's user folder: each is a link to what
// holds it, so a change there is live at once. Only the links that
// `install.yaml` records are kalfa's; a path that kalfa did not link stays as it is.
import { existsSync, lstatSync, mkdirSync, readlinkSync, symlinkSync, unlinkSync } from 'node:fs';
import { dirname, join } from 'node:path';

/** A skill or a rule, where it is, and its path for the harness, relative to HOME or to the repository. */
export interface PlannedLink {
	what: 'skill' | 'rule';
	name: string;
	source: string;
	target: string;
}

export interface Linked {
	report: string[];
	changed: boolean;
	/** The links that are kalfa's now, relative to HOME. */
	links: string[];
}

const isLink = (path: string): boolean => lstatSync(path, { throwIfNoEntry: false })?.isSymbolicLink() ?? false;

/** A path that is there in any form, a broken link too. */
const present = (path: string): boolean => existsSync(path) || isLink(path);

/** Brings the links under `home` to `planned`; `owned` are the ones kalfa made before. */
export function applyLinks(home: string, planned: readonly PlannedLink[], owned: readonly string[], dryRun: boolean): Linked {
	const report: string[] = [];
	const links: string[] = [];
	const writes: { target: string; source: string }[] = [];
	for (const { what, name, source, target: path } of planned) {
		const target = join(home, path);
		if (present(target) && !(owned.includes(path) && isLink(target))) {
			// The one that is there can be a link that a person made to the same folder.
			if (!isLink(target) || readlinkSync(target) !== source) report.push(`${what}s: ${target} exists and kalfa did not link it; the ${what} '${name}' is not linked`);
			continue;
		}
		links.push(path);
		if (isLink(target) && readlinkSync(target) === source) continue;
		report.push(`${what}s: link ${target} → ${source}`);
		writes.push({ target, source });
	}
	const gone = owned.filter((path) => !links.includes(path) && isLink(join(home, path)));
	for (const path of gone) report.push(`remove the link ${join(home, path)}`);
	if (!dryRun) {
		for (const path of gone) unlinkSync(join(home, path));
		for (const { target, source } of writes) {
			if (isLink(target)) unlinkSync(target);
			mkdirSync(dirname(target), { recursive: true });
			symlinkSync(source, target);
		}
	}
	return { report, changed: writes.length + gone.length > 0, links };
}
