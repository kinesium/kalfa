// Refuses a kalfa that writes a form of the Memory home which the newest release
// does not read (docs/releases.md). A release reads the numbers whose snapshots it
// has, since its own test reads a home of each one (test/home-format.test.ts), and
// that test holds what this kalfa writes to the snapshots here. Ends with 1 when
// it refuses, and with 2 when GitHub did not say what the release reads.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { WRITTEN_FORMAT } from '../src/core/memory/home-format.ts';
import { type GitHub, gh, REPOSITORY } from './release-github.ts';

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

if (import.meta.main) {
	try {
		const { release, faults } = readByRelease(gh, snapshotsHere(fileURLToPath(new URL('..', import.meta.url))));
		for (const fault of faults) console.error(`::error::${fault}`);
		if (faults.length > 0) process.exitCode = 1;
		else console.log(`${release} reads what this kalfa writes: the numbers up to ${WRITTEN_FORMAT} of the Memory home`);
	} catch (error) {
		console.error(`::error::nobody knows whether the newest release reads what this kalfa writes, so this does not pass; run it again when GitHub answers: ${(error as Error).message}`);
		process.exitCode = 2;
	}
}
