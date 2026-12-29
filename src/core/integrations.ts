// What kalfa puts into a harness that speaks the contract through an extension
// which is kalfa's (integrations/<harness>/): a link in the harness's own folder.
// The other harnesses of the contract speak it themselves, so nothing is put into them.
import { lstatSync, mkdirSync, readlinkSync, symlinkSync, unlinkSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { KalfaError } from './errors.ts';
import { packageRoot } from './package-root.ts';

/** The extension's file in the package, and where the harness finds it below HOME. */
const LINKS: Readonly<Record<string, { source: string; target: string }>> = {
	pi: { source: 'integrations/pi/kalfa.ts', target: '.pi/agent/extensions/kalfa.ts' },
};

/** Brings the extension of the harness `name` into place, or takes it away; returns the lines of the report. */
export function linkIntegration(name: string, home: string, { remove, dryRun }: { remove: boolean; dryRun: boolean }): string[] {
	const link = Object.hasOwn(LINKS, name) ? LINKS[name]! : undefined;
	if (!link) return [];
	const [source, target] = [join(packageRoot(), link.source), join(home, link.target)];
	const there = lstatSync(target, { throwIfNoEntry: false });
	const at = there?.isSymbolicLink() ? readlinkSync(target) : undefined;
	const isOurs = at?.endsWith(link.source) ?? false;
	if (there && !isOurs) {
		if (remove) return [];
		throw new KalfaError(`${target} exists and is not kalfa's; move it away, then try again`);
	}
	if (remove ? !there : at === source) return [];
	if (!dryRun) {
		if (there) unlinkSync(target);
		if (!remove) {
			mkdirSync(dirname(target), { recursive: true });
			symlinkSync(source, target);
		}
	}
	return [remove ? `remove the link ${target}` : `link ${target} → ${source}`];
}
