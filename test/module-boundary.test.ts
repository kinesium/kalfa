// Modules meet through an `api.ts` (ADR 0008): one imports only that file of
// another, and only of one that its `module.yaml` names. The Core imports none,
// so a Module that is off, or is not there, takes nothing along.
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join, normalize } from 'node:path';
import { test } from 'node:test';
import { loadModuleSource, moduleFolders } from '../src/core/module-source.ts';
import { modulesRoot, packageRoot } from '../src/core/package-root.ts';

const ofTests = /\.test\.ts$|fixtures\.ts$/;

/** The files of kalfa that a file imports, by their paths in the repository. */
const importsOf = (path: string): string[] => [...readFileSync(join(packageRoot(), path), 'utf8').matchAll(/(?:from|import\()\s*'(\.[^']+)'/g)].map(([, target]) => normalize(join(path, '..', target!)));

const filesIn = (dir: string): string[] =>
	readdirSync(join(packageRoot(), dir), { recursive: true, encoding: 'utf8' })
		.filter((name) => name.endsWith('.ts') && !ofTests.test(name))
		.map((name) => join(dir, name));

test('a Module imports only the api.ts of a Module that it names', () => {
	const dirs = [modulesRoot({})];
	for (const name of moduleFolders(dirs)) {
		const { requires, uses } = loadModuleSource(dirs, name).manifest;
		for (const path of filesIn(join('modules', name))) {
			for (const target of importsOf(path)) {
				const [root, other, ...file] = target.split('/');
				if (root !== 'modules' || other === name) continue;
				assert.deepEqual(file, ['api.ts'], `${path} imports ${target}`);
				assert.ok([...requires, ...uses].includes(other!), `${path} imports from ${other}, which modules/${name}/module.yaml does not name under requires: or uses:`);
			}
		}
	}
});

test('the Core and the CLI import no Module', () => {
	for (const path of filesIn('src')) assert.deepEqual(importsOf(path).filter((target) => target.startsWith('modules/')), [], path);
});
