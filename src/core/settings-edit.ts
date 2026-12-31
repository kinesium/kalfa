// A change of the machine settings by a command, with the user's comments and
// order kept. The result is checked before it is written, and it is put in
// place in one step: settings that cannot be read stop every session on a
// machine with two Memory homes (homes.ts). Settings of an older form get the
// form of today with their first change.
import { existsSync, mkdirSync, readFileSync, realpathSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { type Document, isScalar, isSeq, parseDocument } from 'yaml';
import { KalfaError } from './errors.ts';
import { standIn } from './module-names.ts';
import { keysHeld, ONLY_READ } from './only-read-keys.ts';
import { type Settings, settingsFormat, settingsPath } from './settings.ts';
import { parseVersioned, yamlText } from './versioned-file.ts';

/** Makes the change, or with `dryRun` only checks it; returns the settings after it. */
export function editSettings(env: NodeJS.ProcessEnv, change: (settings: Document) => void, { dryRun = false, onlyRead = ONLY_READ['config.yaml'] as readonly string[] } = {}): Settings {
	const path = settingsPath(env);
	const known = existsSync(path);
	const before = known ? readFileSync(path, 'utf8') : `schema: ${settingsFormat.current}\n`;
	const settings = parseDocument(before);
	if (known) toFormOfToday(settings, parseVersioned(before, path, settingsFormat));
	change(settings);
	const text = yamlText(settings, before);
	const after = parseVersioned(text, path, settingsFormat);
	const heldBefore = keysHeld(parseDocument(before).toJS(), onlyRead);
	const added = keysHeld(settings.toJS(), onlyRead).filter((key) => !heldBefore.includes(key));
	if (added.length) throw new KalfaError(`${path} was not changed: this needs ${added.join(', ')}, which this kalfa reads and does not write yet`);
	if (dryRun) return after;
	// The file can be a link into the user's own repository of settings.
	const target = known ? realpathSync(path) : path;
	const whole = `${target}.${process.pid}.new`;
	mkdirSync(dirname(target), { recursive: true });
	writeFileSync(whole, text, { mode: known ? statSync(target).mode & 0o777 : 0o644 });
	renameSync(whole, target);
	return after;
}

/** Writes what the settings mean into a document of an older form; `meant` is how they are read. */
function toFormOfToday(settings: Document, meant: Settings): void {
	if (settings.get('schema') === settingsFormat.current) return;
	settings.set('schema', settingsFormat.current);
	settings.delete('modules-off');
	if (meant.modules) setModules(settings, meant.modules);
}

/** The Module of today that the item of a list means. */
const meantBy = (item: unknown): string => standIn(String(isScalar(item) ? item.value : item));

/** Brings the list of Modules to `names`; an item that stays keeps its place and its comment. */
export function setModules(settings: Document, names: readonly string[]): void {
	const list = settings.get('modules', true);
	if (!isSeq(list)) return settings.set('modules', settings.createNode(names));
	list.items = list.items.filter((item) => names.includes(meantBy(item)));
	const there = list.items.map(meantBy);
	// An empty `modules: []` is in the flow style, which the names put into it would keep.
	if (!there.length) list.flow = !names.length;
	for (const name of names) if (!there.includes(name)) list.add(settings.createNode(name));
}
