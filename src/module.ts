// What a Module's `module.ts` can say (ADR 0008): what it does in the moments of
// a session, its commands, and its step on the machine. What the Module is, its
// `module.yaml` says without any code. This file imports nothing, because `kalfa
// setup modules new` puts it beside a Module that is written elsewhere, as the
// types of `kalfa/module`; kalfa's own types build on it (src/core/events.ts).

/** What started a session, or a new context in it. */
export type SessionStartSource = 'startup' | 'resume' | 'clear' | 'compact' | 'fork' | 'handoff';

/** What started a compaction: `manual` (the user), `auto` (the harness), `handoff` (the session ends and another one goes on), or a harness's own word. */
export type CompactTrigger = string;

/** A Section of a Task, as it was recorded. */
export interface ClosedSection {
	title: string;
	/** Its parts by name, such as `Done` and `Next`. */
	parts: ReadonlyMap<string, string>;
	/** When it closed, ISO 8601 in UTC, and on which machine and commit. */
	closedAt?: string;
	machine?: string;
	commit?: string;
	unpushed?: number;
}

/** What each moment of a session carries, by its name. */
export interface EventFields {
	/** `continues`: the session whose work this one goes on with, by the harness's id of it. */
	'session.start': { source: SessionStartSource; continues?: string };
	/** `typed`: whether the user typed it; left out where the harness does not say. */
	'prompt.submit': { prompt: string; typed?: boolean };
	/** A shell command the agent is about to run. `tool`: the harness's name of the tool that runs it; `call`: the harness's id of this one call. */
	'command.before': { command: string; tool?: string; call?: string };
	/** A file the agent is about to change with a tool of the harness, not with a shell command; `path` is absolute. */
	'file.before': { path: string; tool: string };
	/** A tool of a MCP server that the agent is about to call, as `mcp__<server>__<tool>`, with its whole input. */
	'tool.before': { tool: string; input: Readonly<Record<string, unknown>>; call?: string };
	/** The agent is about to ask the user with the harness's own tool for a question; `tool`: the harness's name of it. A question in the agent's text raises nothing. */
	'question.before': { tool: string };
	/** `durationMs`: how long the tool ran, without the wait for an approval. */
	'tool.after': { tool: string; durationMs?: number };
	/** The context is about to be summarised; `instructions`: what the user said it should keep. */
	'compact.before': { trigger: CompactTrigger; instructions?: string };
	/** `summary` replaces the conversation from now on, in this session or in the one that goes on. */
	'compact.after': { trigger: CompactTrigger; summary: string };
	/** The agent has ended its turn. Nobody waits for its handlers, so nothing that they give back reaches anyone. */
	'turn.end': object;
	/** A Section of a Task was recorded. `switch`: the work moves on, so the context can be renewed when the turn ends. */
	'section.close': { task: string; record: string; section: ClosedSection; switch?: boolean };
	/** A Task was closed. */
	'task.close': { task: string; record: string };
}

/** A moment in a session, the same for every harness. */
export type EventName = keyof EventFields;

/** What every event says of the session it comes from. */
export interface EventBase {
	/** The harness the session runs in, such as `claude` or `castro`. */
	harness: string;
	cwd: string;
	sessionId?: string;
	/** The file of the session's transcript, from a harness that names it. */
	transcript?: string;
	/** The event comes from a subagent, which has a context of its own. */
	subagent?: boolean;
}

export type EventOf<Name extends EventName> = { [Each in Name]: EventBase & { name: Each } & EventFields[Each] }[Name];

/** What a handler gives back. Each part is optional. */
export interface Answer {
	/** Text the agent reads; on `compact.before`, what the summary must keep. */
	context?: string;
	/** Stops the action, with the reason the agent reads. Honoured on `prompt.submit`, `command.before`, `file.before`, `tool.before` and `question.before`. */
	block?: string;
	/** With `block` on `prompt.submit`: the prompt is answered by it and is not kept in the session. */
	quiet?: boolean;
	/** Ends the agent's turn, with the reason the user reads. Honoured on `tool.after`, and on `prompt.submit`, where no turn starts. */
	stop?: string;
	/** Text for the user only. */
	notice?: string;
	/** Asks for the next `event` of this session, once; the handler gets `data` back in `Context.wake`. For an event with `on-wake` in `module.yaml`. */
	wake?: { event: EventName; data?: Readonly<Record<string, string>> };
}

/** What a handler knows besides the event. */
export interface Context<Settings = Record<string, unknown>> {
	/** The Module's own settings, checked, with their defaults. */
	settings: Settings;
	/** The repository around the session; none outside one. */
	project: { root: string } | undefined;
	env: NodeJS.ProcessEnv;
	/** What the harness can, such as `command-block`. */
	capabilities: ReadonlySet<string>;
	/** On an event that this Module asked a wake for in this session: the data it left. */
	wake?: Readonly<Record<string, string>>;
}

/** What a command reads from and writes to. */
export interface CommandIo {
	cwd: string;
	env: NodeJS.ProcessEnv;
	stdin(): Promise<string>;
	/** A line on stdout, and one on stderr. */
	out(text: string): void;
	err(text: string): void;
}

/** A command of a Module: `kalfa <module> <name>`. */
export interface ModuleCommand {
	name: string;
	/** Whom it is for. It decides what the help shows, never what may run. */
	audience: 'person' | 'agent' | 'program';
	/** At most 60 characters. */
	summary: string;
	/** What follows the name, one string for each way to call it. */
	usage: string | readonly string[];
	/** What its help says besides the summary, such as what comes on stdin. */
	about?: string;
	/** The options that their names do not explain, each with what it does. */
	options?: readonly (readonly [name: string, text: string])[];
	/** It runs with its Module off too. */
	runsOff?: true;
	/** Runs with the arguments after the command's name, and returns the exit code. */
	run(args: string[], io: CommandIo): Promise<number>;
}

export interface MachineStepContext {
	env: NodeJS.ProcessEnv;
	/** The Module's folder, where its shipped files are. */
	moduleDir: string;
	/** Report what would change and change nothing. */
	dryRun: boolean;
}

/** What a Module sets up on the machine, outside the settings of any harness. Each function returns the lines of its report. */
export interface MachineStep {
	install(context: MachineStepContext): string[];
	/** Takes away what `install` set up, and nothing else. */
	uninstall(context: MachineStepContext): string[];
	/** Entries for the environment of the agent's commands, by variable name. */
	agentEnv?(context: MachineStepContext): Record<string, string>;
}

/** The default export of a Module's `module.ts`. */
export interface Module<Settings = Record<string, unknown>> {
	/** Its handlers, for the events that `module.yaml` names under `events`. */
	on?: { readonly [Name in EventName]?: (event: EventOf<Name>, context: Context<Settings>) => Answer | undefined | Promise<Answer | undefined> };
	/** Its commands, or what loads them, so that an event does not have to. */
	commands?: readonly ModuleCommand[] | (() => Promise<readonly ModuleCommand[]>);
	machine?: MachineStep;
}
