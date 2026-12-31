// Bundles the CLI into JavaScript that runs on any supported Node, so hooks
// start fast and no machine needs a TypeScript-capable Node. The code of each
// Module, and what only some commands need (the secret scanner of the sync), is
// in chunks of its own, which a hook loads only when it needs them.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { adapters } from '../src/adapters/index.ts';
import { build, type Plugin } from 'esbuild';
import { type BuiltFile, CHUNKS, ENTRY, putBuild } from '../src/core/built-files.ts';
import { shimText } from '../src/cli/shim-text.ts';
import { guardBuild } from '../src/core/live-build.ts';

// dist/ of the folder the machine runs kalfa from is live: only the branch of the releases builds there.
const verdict = guardBuild(process.cwd(), process.env, adapters.values());
if (!verdict.build) {
	console.error(verdict.reason);
	process.exit(1);
}
if (verdict.warning) console.error(verdict.warning);

const DIST = 'dist';

/** The code of kalfa's own Modules, for src/core/own-code.ts: an entry for each folder that has some, so that no list names them. */
const ownCode: Plugin = {
	name: 'own-code',
	setup({ onLoad }) {
		onLoad({ filter: /[\\/]src[\\/]core[\\/]own-code\.ts$/ }, () => {
			const files = readdirSync('modules')
				.map((name) => ({ name, file: resolve('modules', name, 'module.ts') }))
				.filter(({ file }) => existsSync(file));
			const entries = files.map(({ name, file }) => `${JSON.stringify(name)}: () => import(${JSON.stringify(file)})`);
			return { contents: `export const ownCode = { ${entries.join(', ')} };\n`, loader: 'ts', resolveDir: resolve('modules') };
		});
	},
};

const { outputFiles } = await build({
	entryPoints: { [ENTRY.replace(/\.mjs$/, '')]: 'src/cli/bin.ts' },
	outdir: DIST,
	outExtension: { '.js': '.mjs' },
	chunkNames: `${CHUNKS}/[name]-[hash]`,
	splitting: true,
	write: false,
	bundle: true,
	minify: true,
	platform: 'node',
	format: 'esm',
	target: 'node22',
	plugins: [ownCode],
	// CommonJS dependencies (yaml) call require() for Node built-ins.
	banner: {
		js: ["#!/usr/bin/env node", "import { createRequire } from 'node:module';", 'const require = createRequire(import.meta.url);'].join('\n'),
	},
});
const bundle = outputFiles.map(({ path, contents }): BuiltFile => {
	const name = relative(DIST, path);
	return { path: name, content: contents, ...(name === ENTRY && { program: true }) };
});

const program = (path: string, content: string): BuiltFile => ({ path, content, program: true });

const shim = program('kalfa-hook', shimText(readFileSync('src/cli/kalfa-hook.sh', 'utf8')));
const nodeStarter = program('kalfa-node', readFileSync('src/cli/kalfa-node.sh', 'utf8'));
const starter = program('kalfa', readFileSync('src/cli/kalfa.sh', 'utf8'));

// Each Adapter's shell scripts, as dist/adapters/<harness>/<name>: the shim
// runs context-probe; the harness's status line runs status-tap.
const adapterScripts = [...adapters.keys()].flatMap((name) => {
	const from = join('src/adapters', name);
	return readdirSync(from)
		.filter((file) => file.endsWith('.sh'))
		.map((file) => program(join('adapters', name, file.replace(/\.sh$/, '')), readFileSync(join(from, file), 'utf8')));
});

// The types that `kalfa setup modules new` puts beside a Module.
const moduleTypes: BuiltFile = { path: 'module.ts', content: readFileSync('src/module.ts', 'utf8') };

putBuild(DIST, [...bundle, nodeStarter, starter, moduleTypes, ...adapterScripts, shim]);
