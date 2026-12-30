// `kalfa setup modules new` and `check`: a Module that somebody writes, from its
// first files to what is still wrong with it.
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import type { ModuleDirs } from '../../core/module-dirs.ts';
import { moduleProblems, runSamples, type SampleRun } from '../../core/module-check.ts';
import { loadModuleSource, moduleFolders, type ModuleSource } from '../../core/module-source.ts';
import { isModuleFolder } from '../../core/module-sources.ts';
import { newModule } from '../../core/new-module.ts';
import { moduleName } from '../../core/project.ts';
import { type Command, parseCommandArgs, UsageError } from '../command.ts';
import type { Io } from '../io.ts';
import { jsonOption, printJson } from '../json.ts';
import { type Item, plural, printList, say } from '../output.ts';

export function newModuleCommand(): Command {
	return {
		name: 'new',
		audience: 'person',
		summary: 'Write the first files of a Module of your own',
		usage: '<name> [--in <folder>]',
		about: 'It writes a folder with the name: module.yaml says what the Module is, module.ts what it does. Both work as they are.',
		options: [['--in', 'the folder to write it in; this one when left out']],
		async run(args, io) {
			const { values, positionals } = parseCommandArgs(args, { in: { type: 'string' } }, true);
			const [name = '', ...more] = positionals;
			if (more.length || !moduleName.safeParse(name).success) throw new UsageError('give one name: lower-case letters, digits and dashes');
			const { dir, files } = newModule(name, resolve(io.cwd, values.in ?? '.'));
			say(io, `Wrote ${files.join(', ')} in ${dir}`, '', `What is wrong with it: kalfa setup modules check ${dir}`, `Then for this machine: kalfa setup modules add ${dir}, kalfa setup enable ${name}`);
			return 0;
		},
	};
}

/** A Module to check, with those that it can name. */
interface Checked {
	source: ModuleSource;
	known: ReadonlySet<string>;
}

/** The Modules that the arguments mean: folders, names, or without any the Modules that the user added. */
function toCheck(given: readonly string[], cwd: string, dirs: readonly string[]): Checked[] {
	const known = moduleFolders(dirs);
	const folders = given.filter((each) => !known.includes(each) || isModuleFolder(resolve(cwd, each))).map((each) => resolve(cwd, each));
	const missing = folders.find((dir) => !moduleFolders([dir]).length);
	if (missing) throw new UsageError(`${basename(missing)} is no Module that kalfa knows, and ${missing} holds none`);
	const all = new Set([...known, ...moduleFolders(folders), ...folders.flatMap((dir) => moduleFolders([dirname(dir)]))]);
	const inFolders = folders.flatMap((dir) => moduleFolders([dir]).map((name) => loadModuleSource([dir], name)));
	const names = given.length ? given.filter((each) => !folders.includes(resolve(cwd, each))) : moduleFolders(dirs.slice(1));
	return [...inFolders, ...names.map((name) => loadModuleSource(dirs, name))].map((source) => ({ source, known: all }));
}

/** Runs the handlers in a folder that is there for this alone, with a home of its own. */
async function sampled(source: ModuleSource, env: NodeJS.ProcessEnv): Promise<SampleRun[]> {
	const root = mkdtempSync(join(tmpdir(), 'kalfa-check-'));
	try {
		return await runSamples(source, root, { ...env, HOME: root, XDG_CONFIG_HOME: undefined, XDG_DATA_HOME: undefined, XDG_CACHE_HOME: undefined });
	} finally {
		rmSync(root, { recursive: true, force: true });
	}
}

const sampleLine = ({ event, result, failed }: SampleRun): readonly [string, string] => [event, failed === undefined ? (result ? JSON.stringify(result) : 'nothing') : `failed: ${failed}`];

export function checkModuleCommand(moduleDirs: ModuleDirs): Command {
	return {
		name: 'check',
		audience: 'agent',
		summary: 'What is wrong with a Module, before somebody turns it on',
		usage: '[<folder or name>]... [--run] [--json]',
		about: 'It reads module.yaml, loads module.ts and holds the two against each other. Without a name it checks the Modules that you added.',
		options: [['--run', 'also runs each handler once, with a sample of its event and a home folder that is thrown away']],
		async run(args, io: Io) {
			const { values, positionals } = parseCommandArgs(args, { ...jsonOption, run: { type: 'boolean' } }, true);
			const checked = await Promise.all(
				toCheck(positionals, io.cwd, moduleDirs(io.env)).map(async ({ source, known }) => {
					const problems = await moduleProblems(source, known);
					return { name: source.name, dir: source.dir, problems, samples: values.run && !problems.length ? await sampled(source, io.env) : [] };
				}),
			);
			const wrong = checked.filter(({ problems, samples }) => problems.length || samples.some(({ failed }) => failed !== undefined));
			if (values.json) printJson(io, { modules: checked });
			else if (!checked.length) say(io, 'No Module was added on this machine; give a folder: kalfa setup modules check <folder>');
			else {
				const items = checked.map(({ name, dir, problems, samples }): Item => ({ state: problems.length ? 'problem' : 'ok', id: name, text: dir, more: [...problems.map((problem) => ['wrong', problem] as const), ...samples.map(sampleLine)] }));
				printList(io, { title: ['Check', plural(checked.length, 'Module'), wrong.length ? `${wrong.length} with a problem` : 'nothing wrong'], groups: [{ items }] });
			}
			return wrong.length ? 1 : 0;
		},
	};
}
