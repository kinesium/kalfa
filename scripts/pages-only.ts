// Says whether a pull request changes pages alone, which no test can read: `true`
// or `false` on stdout, the reason on stderr. Then the CI runs no tests. The list
// names what is surely a page. Not every Markdown file is one: kalfa ships and
// tests its skills and Rule packs.
//
//   node scripts/pages-only.ts <base>     e.g. HEAD^1 in the merge that the CI checks out
import { execFileSync } from 'node:child_process';
import { onlyPages } from '../src/core/pages.ts';

if (import.meta.main) {
	const [base] = process.argv.slice(2);
	if (!base) {
		console.error('usage: node scripts/pages-only.ts <base>');
		process.exit(2);
	}
	// A file that moved counts at both places.
	const changed = execFileSync('git', ['diff', '--name-only', '--no-renames', '-z', base, 'HEAD'], { encoding: 'utf8' }).split('\0').filter(Boolean);
	const only = onlyPages(changed);
	const other = changed.filter((path) => !onlyPages([path]));
	console.error(only ? `pages alone: ${changed.join(', ')}` : `not pages alone: ${other.length} of ${changed.length} changed files are something else, such as ${other.slice(0, 5).join(', ')}`);
	console.log(only);
}
