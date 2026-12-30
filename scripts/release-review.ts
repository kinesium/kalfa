// Writes the result `release/review` for one commit (docs/releases.md).
//
//   npm run release:review -- <full commit id> good|bad "<one public sentence>"
//   npm run release:review -- <full commit id> --urgent "<reason>"     by a maintainer, who answers in their own terminal
//
// Exit 0: the result is written, 2: it is not.
import { command, fullCommit, type GitHub, gh, publicSentence, writeResult } from './release-github.ts';
import { ownTerminal, type Terminal, writeUrgentResult } from './release-urgent.ts';

const USAGE = 'usage: npm run release:review -- <full commit id> good|bad "<one public sentence>", or <full commit id> --urgent "<reason>"';

export async function review(args: readonly string[], github: GitHub, terminal: Terminal): Promise<number> {
	const [id, verdict = '', text, ...more] = args;
	if (!['good', 'bad', '--urgent'].includes(verdict) || more.length > 0) throw new Error(USAGE);
	const commit = fullCommit(id);
	if (verdict === '--urgent') await writeUrgentResult(github, terminal, commit, 'release/review', text);
	else writeResult(github, commit, 'release/review', verdict === 'good', publicSentence(text));
	return 0;
}

if (import.meta.main) await command('release:review', () => review(process.argv.slice(2), gh, ownTerminal));
