import { existsSync, realpathSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

/** The kalfa package folder: from the source (`src/core/`) and from the bundle (`dist/`) alike. */
export function packageRoot(from = fileURLToPath(import.meta.url)): string {
	for (let at = dirname(from); ; at = dirname(at)) {
		if (existsSync(join(at, 'package.json'))) return at;
		if (dirname(at) === at) throw new Error(`no package.json above ${from}`);
	}
}

/** The package folder by the path that stays with the next release: a release is at `app/<version>`, and `app/current` is a link to the one in use (install.sh). */
export function stableRoot(root = packageRoot()): string {
	const current = join(dirname(root), 'current');
	return existsSync(current) && realpathSync(current) === realpathSync(root) ? current : root;
}

/** Where the Module folders are: the package's own, or KALFA_MODULES_DIR (Module work and the smoke). */
export const modulesRoot = (env: NodeJS.ProcessEnv = process.env): string => env.KALFA_MODULES_DIR || join(stableRoot(), 'modules');
