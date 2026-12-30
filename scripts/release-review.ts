// Writes the result `release/review` for one commit (docs/releases.md).
//
//   npm run release:review -- <full commit id> good|bad "<one public sentence>"
//   npm run release:review -- <full commit id> --urgent "<reason>"     by hand, by a maintainer
//
// Exit 0: the result is written, 2: it is not.
import { command, fullCommit, type GitHub, gh, publicSentence, urgentSentence, writeResult } from './release-github.ts';

const USAGE = 'usage: npm run release:review -- <full commit id> good|bad "<one public sentence>", or <full commit id> --urgent "<reason>"';

export function review(args: readonly string[], github: GitHub): number {
	const [id, verdict = '', text, ...more] = args;
	if (!['good', 'bad', '--urgent'].includes(verdict) || more.length > 0) throw new Error(USAGE);
	const commit = fullCommit(id);
	if (verdict === '--urgent') writeResult(github, commit, 'release/review', true, urgentSentence(text));
	else writeResult(github, commit, 'release/review', verdict === 'good', publicSentence(text));
	return 0;
}

if (import.meta.main) await command('release:review', () => review(process.argv.slice(2), gh));
