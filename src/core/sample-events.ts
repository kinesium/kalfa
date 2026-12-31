// One sample of each event, with every field that an event can have. The check
// of a Module and the check of an environment raise them, and the documents of
// the contract show them (docs/contract.md).
import type { EventFields, EventName, EventOf } from '../module.ts';

export const SAMPLE_SESSION = 'sample-session';

const FIELDS: { [Name in EventName]: EventFields[Name] } = {
	'session.start': { source: 'startup' },
	'prompt.submit': { prompt: 'Make the login page load faster', typed: true },
	'command.before': { command: 'git status' },
	'file.before': { path: '/none/login.ts', tool: 'edit' },
	'tool.before': { tool: 'mcp__tracker__find_issue', input: { id: 5 } },
	'question.before': { tool: 'ask' },
	'tool.after': { tool: 'bash', durationMs: 120 },
	'compact.before': { trigger: 'auto' },
	'compact.after': { trigger: 'auto', summary: 'The login page loads its fonts before the form; the fix is half done.' },
	'turn.end': {},
	'section.close': { task: 'login-speed', record: '/none/login-speed.md', section: { title: 'Fonts load last', parts: new Map([['Done', 'The form shows first.'], ['Next', 'Measure it.']]) } },
	'task.close': { task: 'login-speed', record: '/none/login-speed.md' },
};

/** A sample of the event, from a session in the folder `cwd`. */
export const sampleEvent = <Name extends EventName>(name: Name, cwd: string): EventOf<Name> => ({ harness: 'sample', cwd, sessionId: SAMPLE_SESSION, name, ...FIELDS[name] }) as unknown as EventOf<Name>;
