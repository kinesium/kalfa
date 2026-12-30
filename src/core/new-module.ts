// The first files of a new Module, for a person or an agent who writes one
// (`kalfa setup modules new`): a `module.yaml` and a `module.ts` that work as
// they are, and beside them the types that kalfa gives such a Module.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { KalfaError } from './errors.ts';
import { MODULE_FILE } from './module-source.ts';
import { packageRoot } from './package-root.ts';

export const TYPES_FILE = 'kalfa-module.ts';

const words = (name: string): string => name.charAt(0).toUpperCase() + name.slice(1).replaceAll('-', ' ');

const manifest = (name: string): string => `# What the Module is: kalfa reads this without running anything.
schema: 2
title: ${words(name)}
summary: What it gives, in one line of at most 80 characters
about: >
  More on it, for kalfa setup modules ${name}.
# The Modules that it cannot do without, and those that it works with where they are on.
requires: []
uses: []
# The events that module.ts handles. A condition keeps kalfa from starting for each one of them:
#   command.before: { matches: 'git push', on-failure: block }
events:
  session.start:
# Its settings, each a JSON Schema: under settings.${name} of the machine settings or of kalfa.yaml.
settings:
  line:
    description: What it says to the agent at the start of a session
    type: string
    default: The Module ${name} is on.
# Shell commands that need no question, that ask first, or that are refused.
approvals:
  allow: ['kalfa ${name} hello*']
`;

const code = (name: string): string => `// What the Module ${name} does. kalfa loads this file only when one of its events
// or commands comes. Skills are in skills/<name>/SKILL.md, and rules in rules/<name>.md.
import type { Module } from './${TYPES_FILE}';

interface Settings {
	line: string;
}

export default {
	on: {
		'session.start': (_event, { settings }) => ({ context: settings.line }),
	},
	commands: [
		{
			name: 'hello',
			audience: 'person',
			summary: 'Say that the Module works',
			usage: '',
			async run(_args, io) {
				io.out('It works.');
				return 0;
			},
		},
	],
} satisfies Module<Settings>;
`;

/** The types of a Module, as this kalfa has them. */
function types(): string {
	const file = ['dist/module.ts', 'src/module.ts'].map((path) => join(packageRoot(), path)).find((path) => existsSync(path));
	if (!file) throw new KalfaError(`${packageRoot()} has no types for a Module; run npm run build`);
	return readFileSync(file, 'utf8');
}

/** Writes the Module \`name\` into a new folder in \`parent\`; returns the folder and its files. */
export function newModule(name: string, parent: string): { dir: string; files: string[] } {
	const dir = join(parent, name);
	if (existsSync(dir)) throw new KalfaError(`${dir} exists already`);
	const files = { [MODULE_FILE]: manifest(name), 'module.ts': code(name), [TYPES_FILE]: types() };
	mkdirSync(dir, { recursive: true });
	for (const [path, text] of Object.entries(files)) writeFileSync(join(dir, path), text);
	return { dir, files: Object.keys(files) };
}
