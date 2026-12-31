// Refuses a kalfa that writes a form of the Memory home, or a key of a settings
// file, which the newest release does not read (docs/releases.md). A release reads
// the numbers whose snapshots it has, since its own test reads a home of each one
// (test/home-format.test.ts), and that test holds what this kalfa writes to the
// snapshots here. It reads the keys of its own snapshot (test/settings-keys.test.ts).
// Ends with 1 when it refuses, and with 2 when GitHub did not say what the release reads.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { WRITTEN_FORMAT } from '../src/core/memory/home-format.ts';
import { onlyReadKeys, type SettingsFile } from '../src/core/only-read-keys.ts';
import { type GitHub, gh, REPOSITORY } from './release-github.ts';
import { KEYS_FILE, type SettingsKeys, settingsKeys } from './settings-keys.ts';

const SNAPSHOTS = 'test/fixtures/home-format';

const gitBlobId = (content: Buffer): string => createHash('sha1').update(`blob ${content.length}\0`).update(content).digest('hex');

/** The snapshots of the numbers from 1 to `written`. */
export const snapshotsHere = (root: string, written = WRITTEN_FORMAT): Buffer[] => Array.from({ length: written }, (_, n) => readFileSync(join(root, SNAPSHOTS, `${n + 1}.json`)));

export interface Reading {
	release: string;
	faults: string[];
}

export function readByRelease(github: GitHub, snapshots: readonly Buffer[]): Reading {
	const newest = github.get(`repos/${REPOSITORY}/releases/latest`) as { tag_name: string } | undefined;
	if (!newest) throw new Error('GitHub names no newest release');
	const release = newest.tag_name;
	const files = (github.get(`repos/${REPOSITORY}/contents/${SNAPSHOTS}?ref=${release}`) ?? []) as { name: string; sha: string }[];
	const ids = new Map(files.map(({ name, sha }) => [name, sha]));
	const faults = snapshots.flatMap((snapshot, n) => {
		const format = n + 1;
		const id = ids.get(`${format}.json`);
		if (!id) return [`${release} does not read number ${format} of the Memory home, and this kalfa writes it: leave WRITTEN_FORMAT (src/core/memory/home-format.ts) at a number that ${release} reads, and raise it in a change of its own after a release that has the snapshot of ${format}`];
		return id === gitBlobId(snapshot) ? [] : [`${SNAPSHOTS}/${format}.json is not the one of ${release}: the form of a number that is released stays as it is, and a new form gets a new number`];
	});
	return { release, faults };
}

const KEYS_BEFORE_SNAPSHOTS = 'test/fixtures/settings-keys-before.json';

export const keysBeforeSnapshots = (root: string): SettingsKeys => JSON.parse(readFileSync(join(root, KEYS_BEFORE_SNAPSHOTS), 'utf8')) as SettingsKeys;

function keysOfRelease(github: GitHub, release: string, before: SettingsKeys): SettingsKeys {
	const file = github.get(`repos/${REPOSITORY}/contents/${KEYS_FILE}?ref=${release}`) as { content: string } | undefined;
	return file ? (JSON.parse(Buffer.from(file.content, 'base64').toString('utf8')) as SettingsKeys) : before;
}

function isRead(known: ReadonlySet<string>, key: string): boolean {
	const [path, value] = key.split('=') as [string, string?];
	let at = '';
	for (const step of path.split('/')) {
		if (known.has(`${at}/**`)) return true;
		const next = [step, '*'].map((name) => (at ? `${at}/${name}` : name)).find((each) => known.has(each));
		if (next === undefined) return false;
		at = next;
	}
	const isListed = [...known].some((each) => each.startsWith(`${at}=`));
	return value === undefined || !isListed || known.has(`${at}=${value}`);
}

const isWithin = (key: string, top: string): boolean => key === top || key.startsWith(`${top}/`) || key.startsWith(`${top}=`);

export function settingsFaults(github: GitHub, release: string, { keys, onlyRead, before }: { keys: SettingsKeys; onlyRead: SettingsKeys; before: SettingsKeys }): string[] {
	const ofRelease = keysOfRelease(github, release, before);
	return (Object.keys(keys) as SettingsFile[]).flatMap((file) => {
		const known = new Set(ofRelease[file]);
		const refused = keys[file].filter((key) => !isRead(known, key) && !onlyRead[file].some((top) => isWithin(key, top)));
		const tops = refused.filter((key) => !refused.some((other) => other !== key && isWithin(key, other)));
		return tops.map((key) => `${release} refuses a ${file} with ${key}, and this kalfa does not hold it back: name it with ${release.replace(/^v/, '')} under ${file} in ONLY_READ (src/core/only-read-keys.ts), and take it out in a change of its own after a release that reads it`);
	});
}

if (import.meta.main) {
	try {
		const root = fileURLToPath(new URL('..', import.meta.url));
		const { release, faults: ofHome } = readByRelease(gh, snapshotsHere(root));
		const faults = [...ofHome, ...settingsFaults(gh, release, { keys: settingsKeys(root), onlyRead: { 'config.yaml': onlyReadKeys('config.yaml'), 'kalfa.yaml': onlyReadKeys('kalfa.yaml'), 'module.yaml': onlyReadKeys('module.yaml') }, before: keysBeforeSnapshots(root) })];
		for (const fault of faults) console.error(`::error::${fault}`);
		if (faults.length > 0) process.exitCode = 1;
		else console.log(`${release} reads what this kalfa writes: the numbers up to ${WRITTEN_FORMAT} of the Memory home, and the keys of the settings files`);
	} catch (error) {
		console.error(`::error::nobody knows whether the newest release reads what this kalfa writes, so this does not pass; run it again when GitHub answers: ${(error as Error).message}`);
		process.exitCode = 2;
	}
}
