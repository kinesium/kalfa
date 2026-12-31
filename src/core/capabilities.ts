// A Capability is a harness feature a Module needs. An Adapter declares the set
// its harness has, and a harness that speaks the contract says it itself
// (src/contract); `kalfa setup doctor` lists what a Module loses without one.

export const CAPABILITIES = {
	'context-injection': 'the agent reads text a hook prints at session start, on a prompt or after a tool',
	'command-block': 'a hook can stop a shell command before it runs',
	'file-block': 'a hook can stop a change of a file that the agent makes with a tool of the harness',
	'tool-block': 'a hook can stop a tool of a MCP server before it runs',
	'question-block': 'a hook can stop a question to the user that the agent asks with a tool of the harness',
	transcript: 'a hook can read the session transcript',
	'task-list': 'the harness shows a live task list',
	'status-line': 'the harness runs a command for its status line',
	'background-agent': 'a skill can start a background agent',
	usage: 'kalfa can read the token use of each request, and so the size of the context',
	'turn-stop': "a hook can end the agent's turn after a tool ran, or let a prompt start none",
	'turn-end': "a hook runs when the agent's turn has ended",
	compaction: 'a hook can tell the harness what its context summary must keep, and reads the summary after',
	'instruction-file': 'the harness loads files of rules (instructions) in full at every session start',
	'path-rules': 'the harness loads a rule file only when the agent works on a file that its path patterns match',
	skills: 'the harness finds skills in a folder and loads a skill in full only when the work fits its description',
} as const;

export type Capability = keyof typeof CAPABILITIES;

export function isCapability(name: string): name is Capability {
	return Object.hasOwn(CAPABILITIES, name);
}

/**
 * A duty that an environment can have itself. A Module that names it in `does`
 * stays out there, and one that does it beside other things leaves that out, so
 * that no two programs do the same thing (ADR 0008).
 */
export const DUTIES = {
	'context-renewal': 'it renews the context of a session itself, before that grows too large or its prompt cache ends',
	usage: 'it shows how full a context is, and what a session and an account have used',
	'work-view': 'it shows the user the open Tasks and Notes itself',
} as const;

export type Duty = keyof typeof DUTIES;

export function isDuty(name: string): name is Duty {
	return Object.hasOwn(DUTIES, name);
}
