// The skills in a harness's user folder: each is a link to the folder that
// holds it, so a change there is live at once. Only the links that
// `install.yaml` records are kalfa's; a path that kalfa did not link stays as it is.
import { existsSync, lstatSync, mkdirSync, readlinkSync, symlinkSync, unlinkSync } from 'node:fs';
import { dirname, join } from 'node:path';

/** A skill, its folder, and the folder for the harness, relative to HOME or to the repository. */
export interface PlannedSkill {
	name: string;
	source: string;
	target: string;
}

export interface LinkedSkills {
	report: string[];
	changed: boolean;
	/** The links that are kalfa's now, relative to HOME. */
	links: string[];
}

const isLink = (path: string): boolean => lstatSync(path, { throwIfNoEntry: false })?.isSymbolicLink() ?? false;

/** A path that is there in any form, a broken link too. */
const present = (path: string): boolean => existsSync(path) || isLink(path);

/** Brings the skill links under `home` to `planned`; `owned` are the ones kalfa made before. */
export function applySkillLinks(home: string, planned: readonly PlannedSkill[], owned: readonly string[], dryRun: boolean): LinkedSkills {
	const report: string[] = [];
	const links: string[] = [];
	const writes: { target: string; source: string }[] = [];
	for (const skill of planned) {
		const target = join(home, skill.target);
		if (present(target) && !(owned.includes(skill.target) && isLink(target))) {
			// The one that is there can be a link that a person made to the same folder.
			if (!isLink(target) || readlinkSync(target) !== skill.source) report.push(`skills: ${target} exists and kalfa did not link it; the skill '${skill.name}' is not linked`);
			continue;
		}
		links.push(skill.target);
		if (isLink(target) && readlinkSync(target) === skill.source) continue;
		report.push(`skills: link ${target} → ${skill.source}`);
		writes.push({ target, source: skill.source });
	}
	const gone = owned.filter((path) => !links.includes(path) && isLink(join(home, path)));
	for (const path of gone) report.push(`skills: remove the link ${join(home, path)}`);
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
