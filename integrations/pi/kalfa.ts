// kalfa in pi (https://github.com/earendil-works/pi): an extension that speaks
// kalfa's contract (docs/contract.md). `kalfa setup install --harness pi` links it
// into ~/.pi/agent/extensions. It asks kalfa what to load for a session and what
// each moment of it calls for; what is on, and what that does, is kalfa's.
//
// It has no imports but Node's own, so it works with any pi that has these events.
import { spawn } from 'node:child_process';
import { existsSync, realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

/** What of pi's extension interface it uses. */
interface Context {
	cwd: string;
	hasUI: boolean;
	ui: { notify(text: string, kind: 'info' | 'warning' | 'error'): void; confirm(title: string, text: string): Promise<boolean> };
	sessionManager: { getSessionId(): string; getSessionFile(): string | undefined };
}
// biome-ignore lint/suspicious/noExplicitAny: each event of pi has a type of its own, which pi exports from a package this file must not name.
type Handler = (event: any, context: Context) => unknown;
interface Pi {
	on(event: string, handler: Handler): void;
	sendMessage(message: { customType: string; content: string; display: boolean }, options: { deliverAs: 'steer' }): void;
}

interface Condition {
	matches?: string;
	/** An event that it matches is refused here when kalfa gives no answer. */
	refuse?: string;
}
interface Resources {
	events: Record<string, Condition | undefined>;
	skills: { dir: string }[];
	commands: { ask: string[]; deny: string[] };
	env: Record<string, string>;
	notice: string[];
}
interface Answer {
	context: string[];
	block: string[];
	stop: string[];
	notice: string[];
	summary?: string;
	wake: string[];
}

const SAID = { protocol: 1, harness: 'pi', can: ['context-injection', 'command-block', 'file-block', 'transcript', 'turn-end', 'compaction', 'skills'], does: ['context-renewal'] };
const NOTHING: Answer = { context: [], block: [], stop: [], notice: [], wake: [] };
/** No answer in this time counts as none, so a kalfa that hangs does not hold the session. */
const TIMEOUT_MS = 20_000;

/** kalfa as KALFA_BIN names it, as this file's own package has it, or as it is on the PATH. */
function program(): [string, string[]] {
	if (process.env.KALFA_BIN) return [process.env.KALFA_BIN, []];
	const dist = join(dirname(realpathSync(fileURLToPath(import.meta.url))), '..', '..', 'dist');
	const built = join(dist, 'kalfa.mjs');
	return existsSync(built) ? [join(dist, 'kalfa-node'), [built]] : ['kalfa', []];
}

/** Asks kalfa with one document; throws with kalfa's reason. */
function ask<T>(command: 'event' | 'resources', document: object): Promise<T> {
	const [file, args] = program();
	return new Promise((resolve, reject) => {
		const child = spawn(file, [...args, 'setup', command], { stdio: ['pipe', 'pipe', 'pipe'], timeout: TIMEOUT_MS });
		let [out, err] = ['', ''];
		child.stdout.on('data', (text) => (out += text));
		child.stderr.on('data', (text) => (err += text));
		child.on('error', reject);
		child.on('close', () => {
			try {
				const answer = JSON.parse(out) as T & { error?: string };
				if (answer.error) reject(new Error(answer.error));
				else resolve(answer);
			} catch {
				reject(new Error(err.trim().split('\n')[0] || 'kalfa gave no answer'));
			}
		});
		child.stdin.on('error', () => {});
		child.stdin.end(JSON.stringify({ ...SAID, ...document }));
	});
}

/** The simple commands of a shell line, without the variables set before them. */
const commandsIn = (line: string): string[] => line.split(/&&|\|\||[;|\n]/).map((each) => each.trim().replace(/^(?:\w+=\S*\s+)+/, ''));

/** Whether a command is one of the patterns, where `*` is any text. */
function isOneOf(line: string, patterns: readonly string[]): boolean {
	const tests = patterns.map((pattern) => new RegExp(`^${pattern.split('*').map((part) => part.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('.*')}$`, 's'));
	return commandsIn(line).some((command) => tests.some((test) => test.test(command)));
}

/** The tools of pi that change a file, and the folder that is pi's own, for whose files nothing is asked. */
const FILE_TOOLS: ReadonlySet<string> = new Set(['edit', 'write']);
const ownFolder = (): string => resolve(process.env.PI_CODING_AGENT_DIR || join(homedir(), '.pi', 'agent'));

export default function kalfa(pi: Pi): void {
	/** What the session loads; asked once for each session. */
	let resources: Promise<Resources | undefined> = Promise.resolve(undefined);
	/** The report of kalfa, which stays in the system prompt, and what goes along with the next prompt. */
	let report: string[] = [];
	let beside: string[] = [];
	let woken = new Set<string>();

	const tell = (context: Context, lines: readonly string[], kind: 'info' | 'warning' = 'info') => {
		if (lines.length && context.hasUI) context.ui.notify(lines.join('\n'), kind);
	};

	/** Raises the event when a Module waits for it; a fault of kalfa is told, and stops only what kalfa named for it. */
	async function raise(event: string, fields: object, context: Context): Promise<Answer> {
		const said = { cwd: context.cwd, sessionId: context.sessionManager.getSessionId(), transcript: context.sessionManager.getSessionFile(), event, ...fields };
		const condition = (await resources)?.events[event];
		const fits = (pattern: string) => new RegExp(pattern, 'u').test(JSON.stringify(said));
		const waits = condition && (!condition.matches || fits(condition.matches));
		if (!waits && !woken.has(event)) return NOTHING;
		try {
			const answer = await ask<Answer>('event', said);
			woken = new Set(answer.wake);
			tell(context, [...(answer.summary ? [answer.summary] : []), ...answer.notice]);
			return answer;
		} catch (error) {
			const why = (error as Error).message;
			tell(context, [`kalfa: ${why}`], 'warning');
			return condition?.refuse && fits(condition.refuse) ? { ...NOTHING, block: [`kalfa has to judge this step before it runs, and gave no answer (${why}). Tell the user, who can run it themself, and do not try another way.`] } : NOTHING;
		}
	}

	/** Has the agent read text in the turn that goes on, before its next request. */
	const steer = (context: readonly string[]) => {
		if (context.length) pi.sendMessage({ customType: 'kalfa', content: context.join('\n\n'), display: false }, { deliverAs: 'steer' });
	};

	const SOURCES: Record<string, string> = { startup: 'startup', new: 'clear', resume: 'resume', reload: 'resume', fork: 'fork' };

	pi.on('session_start', async ({ reason }, context) => {
		const said = { cwd: context.cwd, sessionId: context.sessionManager.getSessionId() };
		resources = ask<Resources>('resources', said).catch((error: Error) => {
			tell(context, [`kalfa: ${error.message}`], 'warning');
			return undefined;
		});
		const loaded = await resources;
		if (!loaded) return;
		Object.assign(process.env, loaded.env);
		tell(context, loaded.notice, 'warning');
		beside = [];
		woken = new Set();
		report = (await raise('session.start', { source: SOURCES[reason as string] ?? 'startup' }, context)).context;
	});

	pi.on('resources_discover', async () => ({ skillPaths: (await resources)?.skills.map(({ dir }) => dir) ?? [] }));

	pi.on('input', async ({ text, source }, context) => {
		const { block, stop, context: given } = await raise('prompt.submit', { prompt: text, typed: source === 'interactive' }, context);
		const refused = [...block, ...stop];
		if (refused.length) {
			tell(context, refused, 'warning');
			return { action: 'handled' };
		}
		beside.push(...given);
		return { action: 'continue' };
	});

	pi.on('before_agent_start', ({ systemPrompt }) => {
		const content = beside.join('\n\n');
		beside = [];
		return {
			...(report.length && { systemPrompt: `${systemPrompt}\n\n${report.join('\n\n')}` }),
			...(content && { message: { customType: 'kalfa', content, display: false } }),
		};
	});

	pi.on('tool_call', async ({ toolName, toolCallId, input }, context) => {
		if (FILE_TOOLS.has(toolName)) {
			const path = resolve(context.cwd, String(input.path).replace(/^~(?=\/|$)/, homedir()));
			if (path.startsWith(ownFolder() + sep)) return undefined;
			const { block } = await raise('file.before', { path, tool: toolName }, context);
			return block.length ? { block: true, reason: block.join('\n') } : undefined;
		}
		if (toolName !== 'bash') return undefined;
		const command = String(input.command);
		const { ask: asks = [], deny = [] } = (await resources)?.commands ?? {};
		if (isOneOf(command, deny)) return { block: true, reason: 'kalfa refuses this command' };
		const { block, context: given } = await raise('command.before', { command, tool: toolName, call: toolCallId }, context);
		steer(given);
		if (block.length) return { block: true, reason: block.join('\n') };
		if (isOneOf(command, asks) && !(context.hasUI && (await context.ui.confirm('Run this command?', command)))) return { block: true, reason: 'The user did not allow this command.' };
		return undefined;
	});

	pi.on('tool_result', async ({ toolName }, context) => {
		steer((await raise('tool.after', { tool: toolName }, context)).context);
	});

	const TRIGGERS: Record<string, string> = { manual: 'manual', threshold: 'auto', overflow: 'auto' };

	pi.on('session_before_compact', async ({ reason, customInstructions, preparation }, context) => {
		const { context: keep } = await raise('compact.before', { trigger: TRIGGERS[reason as string] ?? 'auto', instructions: customInstructions }, context);
		// The words of the summary's own request are pi's; what is said last in the conversation is kept in it.
		if (keep.length) preparation.messagesToSummarize.push({ role: 'user', content: [{ type: 'text', text: keep.join('\n\n') }], timestamp: Date.now() });
	});

	pi.on('session_compact', async ({ reason, compactionEntry }, context) => {
		await raise('compact.after', { trigger: TRIGGERS[reason as string] ?? 'auto', summary: compactionEntry.summary }, context);
		report = (await raise('session.start', { source: 'compact' }, context)).context;
	});

	pi.on('agent_settled', (_event, context) => void raise('turn.end', {}, context));
}
