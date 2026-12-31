---
title: "kalfa in any environment: one contract, Modules anyone can write, and Castro as its first harness"
description: "kalfa becomes the agent workflow of any harness and any session host through one versioned contract, every Module can be turned on, off or written outside kalfa, and Castro gives up its own tasks, ideas and lessons for kalfa's."
type: plan
status: active
topics: [agents, tooling]
---

kalfa and Castro each have tasks, notes, memory and handoffs.
This Plan puts the workflow in kalfa alone, for every harness, and leaves Castro what only a harness can do.
[ADR 0008](adr/0008-environments-and-modules.md) records what was decided of it on 2026-12-29, and what it changes in the ADRs before it.

## The boundary

**What should still hold after a change from Castro to Claude Code tomorrow is kalfa's.**
**What needs the running model, the screen or an account is the harness's.**

| kalfa handles | Module | The environment handles |
|---|---|---|
| What the work is: Tasks, Plans, Notes | `planner` | Running the model, its tools and its sessions |
| How agents should work | `rules` | Everything drawn, and every question asked on screen |
| What was learned and decided | `memory` | When the context is renewed, and the turn that does it |
| What an agent may not do | `guardrails`, `infra` | Transcripts and the search in them |
| Sessions that give work to each other | `agents` | Accounts, limits and what the use costs |
| The same memory on several machines | `sync` | File snapshots, review and undo |
| The words that tell an agent all of this | each Module's skills | The words for its own tools |

## The contract

An environment is a harness (runs the agent), a session host (owns the windows), or both.
It meets kalfa in four places, each a JSON document with a `protocol` number, and each optional.

| Part | Goes | Carries | Today |
|---|---|---|---|
| Events | harness to kalfa and back | The seven moments of a session; the answer is context, a refusal or a notice | Claude Code only |
| Resources | kalfa to harness | Skills, rules, commands that ask or are refused, and variables for the agent's commands | Written into Claude Code's files only |
| Host | kalfa to the window's owner | List, start, prompt, close, notify | booster by name, and it always starts Claude |
| Data | screens from and to kalfa | Tasks, Plans, Notes, memory, Modules, and the folders to watch | There, `schema: 2`; booster uses it |

```json
{ "protocol": 1, "harness": "castro", "can": ["context-injection", "command-block", "skills"],
  "does": ["context-renewal", "usage"], "cwd": "/work/shop", "sessionId": "01a2", "source": "startup" }
```

```json
{ "protocol": 1, "context": ["Open Tasks in this repository: ..."], "block": [], "stop": [], "notice": [] }
```

- `can` is today's Capabilities, said by the harness itself, with today's fallbacks.
- `does` is new: what the environment does itself, so the Module for it stays out. Castro renews its context and counts its use, so `meter` never runs there.
- A harness whose hooks cannot change gets an Adapter in kalfa. One that can run code speaks the contract itself, as Castro, plain pi and OpenCode can.
- `kalfa setup check <harness>` raises each event with sample payloads. An environment is supported once it passes.

The seven events are the right ones for more than Claude Code (from the harnesses' own documentation, 2026-12-29):

| Event | Codex | Copilot CLI | Gemini CLI | Cursor | pi, Castro |
|---|---|---|---|---|---|
| `session.start` | `SessionStart` | `sessionStart` | `SessionStart` | `sessionStart` | `session_start` |
| `prompt.submit` | `UserPromptSubmit` | gives no context back | `BeforeAgent` | `beforeSubmitPrompt` | `before_agent_start` |
| `command.before` | `PreToolUse` | `preToolUse` | `BeforeTool` | `beforeShellExecution` | `tool_call` |
| `tool.after` | `PostToolUse` | `postToolUse` | `AfterTool` | `postToolUse` | `tool_result` |
| `compact.before` | `PreCompact` | `preCompact` | `PreCompress` | `preCompact` | `session_before_compact` |
| `compact.after` | `PostCompact`, without the summary | none found | none | none found | `session_compact` |
| `turn.end` | `Stop` | `agentStop` | `AfterAgent` | `stop` | `agent_settled` |

A host names itself to its sessions with two variables, `KALFA_HOST` (its program) and `KALFA_SESSION` (its id of the session), and answers five verbs.
So a new host needs no change in kalfa, and `herdr` becomes a host instead of a Module.

| Verb | booster | Casterm today |
|---|---|---|
| `sessions` | `list -json` | `state` |
| `start` | `new`, always Claude | `new-agent --agent --cwd --prompt --background`; it cannot set variables yet |
| `prompt`, only when free | `prompt -if-ready` | `send --enter`; it does not look whether the input is free |
| `close`, once idle | `close -idle` | `wait --until agent`, then `close` |
| `notify` | `result` | `notify` |

## Modules

Three things stand in the way today.
A Module is declared in five places (its folder, `src/modules/index.ts`, `src/cli/commands`, `listed-modules.ts`, `json.ts`).
One from outside kalfa can hold skills and rules but no code.
And nothing says that a Module needs another one, although `agents` imports from `sync` in 24 places.

One folder is the whole Module, inside kalfa and outside:

```
modules/guardrails/
  module.yaml   what it is, readable without running anything
  module.ts     what it does: handlers, commands, its step at install
  skills/  rules/  test/
```

```yaml
schema: 2
title: Guardrails
summary: No push to main, and git commands that throw work away ask first
recommended: true
requires: []         # turned on with it
uses: []             # worked with where they are on
does: []             # stays out where the environment does this itself
events:
  command.before: { matches: 'push|GIT_CONFIG_', on-failure: block }
settings:
  protected-branches: { about: Branches no agent pushes to, default: [main, master] }
```

```ts
import type { Module } from 'kalfa/module';

export default {
	on: { 'command.before': (event, context) => refusal(event.command, context.settings) },
} satisfies Module;
```

- **No Module is always on.** `planner` and `rules` become ordinary, recommended ones. The Core keeps only what runs Modules: events, settings, storage, the contract and the CLI.
- **Modules meet through an `api.ts`**, only that of a Module they name in `requires` or `uses`; a test refuses any other import.
- **The manifest is data.** A picker, the event table and the documentation read it, and only a Module whose event came is loaded.
- **`kalfa setup modules new <name>`** makes one, `check` tests it, and `add <folder or git address>` turns on one from elsewhere, pinned to a commit.
- **A repository only names Modules.** Code comes from a folder that the Operator added on the machine, as today, so a cloned repository can run nothing.
- A Module that does not load is left out with a notice, or refuses the command where it is a guard.

## One word for each thing

| In Castro | In kalfa | Keep |
|---|---|---|
| Task with a live state | Task Record with Sections | **One Task.** On top Castro's live state: goal, Steps, open questions, files. Below kalfa's Sections, finish line and proof. Any number of branches, none too, and folders outside git. |
| Plan, the task's checklist | Plan, a page over several Tasks | **Plan** is the page. A Task has **Steps**. |
| Idea | Note, deferred item | **Note.** Castro's `/idea <text>` adds one. Casterm's board draws the Notes, as booster's does. |
| Lesson, preference | Rule, Memory record | **Rule** and **Memory record.** Agents write them at once, and each write is a commit, so Castro shows what is new and undoes it. |
| Briefing | Session report | **kalfa's report**, with Castro's latest sessions added. |
| Handoff, what a session leaves for the next | Checkpoint, a harness's summary | **Handoff.** The harness decides when and asks kalfa what to keep; kalfa stores the text with the Task. |
| Checkpoint, a snapshot of files | - | **Checkpoint** is the snapshot. |
| - | Handoff, the short view of a record | The Task's **brief**. |
| Automatic handoff | Auto mode, Reset | The environment's own. `meter` does it only where the harness does not. |
| Helper, result note (not built) | Worker, orchestrator, request, waiting result | **kalfa's.** Scouts, read-only helpers hidden inside one session and not built either, stay Castro's. |
| Orchestrator, the overview | Orchestrator session | **kalfa's.** Castro's overview is called Sessions, as its command is. |
| The user | The Operator | **The user** in what agents read, since each harness's own prompt says it. |

A review before a lesson counts did not work on either side: ADR 0003 dropped it after 19 proposals waited, and 56 of Castro's 66 lessons wait today.
A look afterwards, with undo, is also how Castro treats file edits.

## Castro

- **Goes:** its storage and tools for tasks, ideas and lessons, with their instructions, about 2,700 of 33,600 lines.
- **Reads kalfa instead:** `/task`, `/idea`, `/lessons`, the landing, the message box, the sessions overview, the finishing form.
- **Stays:** handoffs, session history, accounts, usage, background commands, questions, ask before editing, checkpoints, review, the look, updates.
- Without kalfa Castro is a complete plain harness, with no tasks.

**The first start** asks one question, after the offer to import a setup:

```
How should agents work here?

❯ Recommended   Tasks and notes, rules, memory, guardrails
  Choose        Pick the parts yourself
  None          Castro stays a plain agent; /kalfa changes this any time
```

*Choose* lists every Module that kalfa has, by its `title` and `summary`, ticks what a choice requires, and says what one needs first:

```
● Tasks and notes   What is worked on, carried over between sessions
● Rules             How agents should work, everywhere or in one project
● Memory            What was learned and decided, found when it matters
● Guardrails        No push to main; destructive git commands ask first
○ Agents            Sessions that give each other work      needs Casterm or booster
○ Sync              The same memory on your other machines  needs a private repository
```

- The list comes from kalfa's manifests, so a new Module needs no release of Castro.
- *None* downloads nothing. The other two download kalfa's release, checked as Castro checks its own.
- A machine has one kalfa. Where it is there already, Castro offers it as it is set up.
- A yes in Castro changes nothing in another harness.

## What was tried

On 2026-12-29, on a copy of kalfa 3c2d1a4 and with pi 1.12.0 and a scripted model:

- The events part took 46 lines in kalfa and 51 in a pi extension. The report reached the system prompt, seven skills loaded with no file written into the repository, and `--operator` was refused.
- The push guard needs the variables. Without them pi pushed to `main` and nothing said so; with them kalfa refused it.
- Castro's handoff fits the events there are. `compact.before` said what to keep, `compact.after` stored the text with the Task, and the next `session.start` gave the Task back.
- An outside Module with code blocked a command, at no cost that could be measured (107 against 111 ms).
- One call takes 90 to 180 ms, and a write runs git and waits on a lock. So kalfa stays a program of its own: inside Castro's process it would stop the screen.
- `kalfa setup install` changed only Claude Code's settings, with about 70 entries. Castro cannot run it as it is.

## What was rejected

- **Castro ships kalfa as a library.** Two versions would share one storage, whose format changed three times in December.
- **Castro loads a pi extension from kalfa.** pi's extension interface changes between minor versions and Castro pins pi, so the two would have to be released together. The contract keeps them apart.
- **kalfa as an MCP server.** Its tools would sit in every session's prompt, and events, rules and guards would still need all of the above. The CLI works wherever there is a shell.

## 1. A kalfa that can be installed

**Done when:** a Mac without kalfa has it after one command, and an install for one harness leaves every other harness's settings byte for byte as they were.

- [x] `kalfa setup install --harness <name>`, a release with one file and its provenance, and `install.sh`.
- [x] A licence: MIT.
- [x] The first release: 0.2.0, on 30 December 2026.

## 2. The contract

**Done when:** `kalfa setup check` passes for Claude Code and pi, a push to `main` is refused in both, and booster works unchanged.

- [x] Events and resources as documents with `protocol: 1`, `can` and `does`, and a small extension for plain pi.

## 3. Modules

**Done when:** a Module made with `new` outside kalfa refuses a command in a real session, and each Module kalfa ships can be turned off.

- [x] One folder per Module, `requires` and `uses`, no Module that is always on, and `new`, `check` and `add`.

## 4. One Task

**Done when:** Castro's 126 tasks turn into Tasks and back with nothing lost, 24 with several branches and 54 with none among them.

- [x] Steps and open questions in the Task's live part, `branches`, Tasks without a branch or a repository, and the new words of the table above.

## 5. Castro speaks the contract

**Done when:** a week of work on Castro ran on kalfa, with Castro's own task, idea and lesson tools off there.

- [x] Castro raises the events, loads the resources and draws from the data, wherever kalfa is on.
- [ ] The week of work.

## 6. The first start

**Done when:** a clean Mac gets from the installer to a first session with the chosen Modules, and the tasks, ideas and lessons of an existing one are in kalfa after a dry run.

- [x] The question, the picker and `/kalfa`, the move of what is there, and the end of Castro's own versions.
- [x] The clean Mac, tried on 31 December 2026 in an empty home with macOS's own path alone: Castro 0.12.0's installer, the question, kalfa 0.3.2 with its provenance checked, and a first session with guardrails, memory, planner and rules.

## 7. Hosts

**Done when:** a session in Casterm gives work to a worker in Castro and gets its result.

- [x] The five verbs, with booster behind them as it was.
- [x] Casterm answers them. Castro's Phase 7 is built on it.
- [x] Casterm's board draws the Notes, and the Tasks with the agent that has each.
- [ ] Herdr as a host: until then it stays a Module.
