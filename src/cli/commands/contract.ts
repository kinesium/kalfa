// The commands of the contract (ADR 0008, docs/contract.md): a harness asks
// kalfa with one JSON document on stdin and gets one on stdout, and `check` says
// how a harness or a session host keeps to it.
import { checkHarness, checkHost, type HarnessCheck } from '../../contract/check.ts';
import { DUTIES } from '../../core/capabilities.ts';
import { PROTOCOL } from '../../contract/documents.ts';
import { answerEvent } from '../../contract/event.ts';
import { knownHarnesses, rememberRefusal } from '../../contract/known-harness.ts';
import { answerResources } from '../../contract/resources.ts';
import { KalfaError } from '../../core/errors.ts';
import type { HomeSyncOf } from '../../core/home-sync.ts';
import { moduleDirsOrOwn } from '../../core/module-dirs.ts';
import type { Registry } from '../../core/registry.ts';
import { type Command, parseCommandArgs, UsageError } from '../command.ts';
import type { Io } from '../io.ts';
import { jsonOption, printJson } from '../json.ts';
import { type Item, printList, say } from '../output.ts';

/** Answers the document on stdin with one on stdout; what kalfa cannot read is refused in one too, with the exit code 1. */
async function answered(io: Io, answer: (text: string) => Promise<{ document: object; given?: readonly (() => void)[] }>): Promise<number> {
	const text = await io.stdin();
	try {
		const { document, given = [] } = await answer(text);
		io.out(JSON.stringify(document));
		for (const each of given) each();
		return 0;
	} catch (error) {
		if (!(error instanceof KalfaError)) throw error;
		rememberRefusal(io.env, text, error.message);
		io.out(JSON.stringify({ protocol: PROTOCOL, error: error.message }));
		return 1;
	}
}

export const eventCommand = (registry: Registry, homeSyncOf?: HomeSyncOf): Command => ({
	name: 'event',
	audience: 'program',
	summary: 'Answer one event of a harness that speaks the contract',
	usage: '(the event is one JSON document on stdin)',
	about: 'The answer is one JSON document on stdout: context for the agent, a refusal, a stop, a notice for the user. docs/contract.md has both.',
	async run(args, io) {
		parseCommandArgs(args, {});
		return answered(io, async (text) => {
			const { answer, given } = await answerEvent(text, io.env, registry, homeSyncOf);
			return { document: answer, given };
		});
	},
});

export const resourcesCommand = (registry: Registry): Command => ({
	name: 'resources',
	audience: 'program',
	summary: 'What a harness loads and sets for a session in a folder',
	usage: '(the question is one JSON document on stdin)',
	about: `The answer is one JSON document on stdout: the events to raise, skills, rules, commands that ask or are refused, and variables. A Module stays out where the harness says that it does its work itself (${Object.keys(DUTIES).join(', ')}).`,
	async run(args, io) {
		parseCommandArgs(args, {});
		return answered(io, async (text) => ({ document: await answerResources(text, io.env, registry, moduleDirsOrOwn(io.env)) }));
	},
});

function printCheck(io: Io, { name, known, lines, lost, passes }: HarnessCheck): void {
	const items = lines.map(({ state, what, last, for: modules }): Item => ({ state, id: what, facts: [last ?? ''], text: modules.length ? `for ${modules.join(', ')}` : '' }));
	printList(io, {
		title: ['Contract', name, passes ? 'it passes' : 'something is missing'],
		groups: [
			{ items: [{ id: 'can', text: [...known.can].join(', ') || 'nothing' }, { id: 'does', text: [...known.does].join(', ') || 'nothing itself' }, ...(known.cap ? [{ id: 'cap', text: `${known.cap} characters of context at one event` }] : [])] },
			{ title: 'What it asked', items },
			...(lost.length ? [{ title: 'What the Modules here lose, since it does not say that it can', items: lost.map(({ module, capability, without }): Item => ({ id: module, facts: [capability], text: without })) }] : []),
		],
		after: [...(known.unknown.length ? [`Words that this kalfa does not know: ${known.unknown.join(', ')}`] : []), ...(known.refused ? [`Refused at ${known.refused.at}: ${known.refused.why}`] : [])],
	});
}

export const checkCommand = (registry: Registry): Command => ({
	name: 'check',
	audience: 'agent',
	summary: 'How a harness or a session host keeps to the contract',
	usage: ['[<harness>] [--json]', '--host <program> [--start] [--json]'],
	about: 'For whoever writes one (docs/contract.md). Use a harness for one session: then this shows which events came, which did not though a Module waits for them, and what kalfa refused. A host is asked for its sessions.',
	options: [['--start', 'the host also starts a session in this folder, which is closed again']],
	async run(args, io) {
		const { values, positionals } = parseCommandArgs(args, { ...jsonOption, host: { type: 'string' }, start: { type: 'boolean' } }, true);
		const [name, ...more] = positionals;
		if (more.length || (values.host && name)) throw new UsageError('give one harness, or none for all of them, or a host with --host');
		if (values.host) {
			const { host, lines, passes } = checkHost(values.host, { start: values.start ?? false, cwd: io.cwd }, io.env);
			if (values.json) printJson(io, { host, lines, passes });
			else printList(io, { title: ['Contract', host, passes ? 'it passes' : 'something is wrong'], groups: [{ items: lines.map(({ verb, problem, said }): Item => ({ state: problem ? 'problem' : 'ok', id: verb, text: problem ?? said })) }] });
			return passes ? 0 : 1;
		}
		const names = name === undefined ? knownHarnesses(io.env) : [name];
		const checks = names.map((each) => checkHarness(each, io.env, registry)).filter((check) => check !== undefined);
		if (name !== undefined && !checks.length) throw new KalfaError(`${name} has asked kalfa nothing on this machine`);
		if (values.json) printJson(io, { harnesses: checks.map(({ known: { can, does, ...known }, ...check }) => ({ ...check, ...known, can: [...can], does: [...does] })) });
		else if (!checks.length) say(io, 'No harness that speaks the contract has asked kalfa anything on this machine.');
		else for (const check of checks) printCheck(io, check);
		return checks.every(({ passes }) => passes) ? 0 : 1;
	},
});
