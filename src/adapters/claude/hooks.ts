// The Claude Code hooks that raise the Core events.
import type { CoreEventName } from '../../core/events.ts';

/** The tools of Claude Code that change a file, by its path. */
export const FILE_TOOLS = ['Edit', 'Write', 'NotebookEdit'] as const;

/** The tools of Claude Code that run a shell command, each in its `command`; that of PowerShell reads no line of a POSIX shell. */
export const SHELL_TOOLS = ['Bash', 'Monitor'] as const;

/** The tool of Claude Code that asks the user a question. The approval of a plan has a tool of its own. */
export const QUESTION_TOOL = 'AskUserQuestion';

/** The Claude Code hook (and tool matcher) that raises each Core event. */
export const CLAUDE_HOOKS: Partial<Record<CoreEventName, { hook: string; matcher?: string }>> = {
	'session.start': { hook: 'SessionStart' },
	'prompt.submit': { hook: 'UserPromptSubmit' },
	'command.before': { hook: 'PreToolUse', matcher: SHELL_TOOLS.join('|') },
	'file.before': { hook: 'PreToolUse', matcher: FILE_TOOLS.join('|') },
	// A matcher without the `.*` would be the name of one tool.
	'tool.before': { hook: 'PreToolUse', matcher: '^mcp__.*' },
	'question.before': { hook: 'PreToolUse', matcher: QUESTION_TOOL },
	'tool.after': { hook: 'PostToolUse' },
	'compact.before': { hook: 'PreCompact' },
	'compact.after': { hook: 'PostCompact' },
	// Not for a turn that the user interrupts, nor for a subagent's, which has a hook of its own.
	'turn.end': { hook: 'Stop' },
};
