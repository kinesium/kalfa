// Packs a built kalfa into the file of a release: `kalfa-<version>.tar.gz` with
// the bundle, the Modules without their source, which the bundle has, and the
// extensions of the harnesses, and install.sh, which a program runs that has
// checked the file itself, as Castro does.
//
//   node scripts/pack.ts <folder for the file>
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const [out] = process.argv.slice(2);
if (!out) {
	console.error('usage: node scripts/pack.ts <folder for the file>');
	process.exit(2);
}
const pkg = JSON.parse(readFileSync('package.json', 'utf8')) as Record<string, unknown>;
const { version } = pkg as { version: string };
const tag = process.env.KALFA_RELEASE_TAG;
if (tag && tag !== `v${version}`) throw new Error(`the tag ${tag} is not that of the version ${version} in package.json`);

const stage = mkdtempSync(join(tmpdir(), 'kalfa-pack-'));
try {
	cpSync('dist', join(stage, 'dist'), { recursive: true });
	cpSync('integrations', join(stage, 'integrations'), { recursive: true });
	cpSync('modules', join(stage, 'modules'), { recursive: true, verbatimSymlinks: true, filter: (path) => !path.endsWith('.ts') });
	for (const file of ['README.md', 'LICENSE', 'install.sh']) if (existsSync(file)) cpSync(file, join(stage, file));
	const { name, description, type, bin, engines } = pkg;
	writeFileSync(join(stage, 'package.json'), `${JSON.stringify({ name, version, description, type, bin, engines }, null, 2)}\n`);
	mkdirSync(out, { recursive: true });
	const file = resolve(out, `kalfa-${version}.tar.gz`);
	const tar = spawnSync('tar', ['-czf', file, '-C', stage, '.'], { stdio: 'inherit', env: { ...process.env, COPYFILE_DISABLE: '1' } });
	if (tar.status !== 0) throw new Error(`tar failed (${tar.status})`);
	console.log(file);
} finally {
	rmSync(stage, { recursive: true, force: true });
}
