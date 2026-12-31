---
type: reference
title: The contract between kalfa and an environment
---

# The contract

An environment is a harness, which runs the agent, a session host, which owns the windows, or both.
It meets kalfa in four places, and each of them is optional: [events](#events), [resources](#resources), the [host](#host) and the [data](#data).
Every document is one JSON object with a `protocol` number, which is `1` today.
[ADR 0008](adr/0008-environments-and-modules.md) says why it has this form.

A harness that kalfa has an Adapter for, such as Claude Code, needs none of this.
Castro speaks the contract itself, and [integrations/pi/kalfa.ts](../integrations/pi/kalfa.ts) speaks it for pi in 200 lines, so read that one first.

## What a harness says of itself

These fields stand in every question of a harness.

| Field | Says |
|---|---|
| `protocol` | `1` |
| `harness` | Its name: lower-case letters, digits and dashes |
| `can` | The words below that hold for it |
| `does` | What it does itself, so that the Module for it stays out |
| `cwd` | The folder of the session, as an absolute path |
| `sessionId` | Its own id of the session |
| `cap` | The most characters of context that it gives to the agent at one event; left out, there is no limit |

`can` decides what kalfa falls back to.
A harness that does not say `skills` gets a line in the context that says which file to read, for example.

| `can` | Means |
|---|---|
| `context-injection` | The agent reads the `context` of an answer |
| `command-block` | A `block` stops a shell command before it runs |
| `file-block` | It raises `file.before`, and a `block` stops the change of the file |
| `tool-block` | It raises `tool.before`, and a `block` stops the call of the tool |
| `question-block` | It raises `question.before`, and a `block` stops the question |
| `turn-stop` | A `stop` ends the turn after a tool, or lets a prompt start none |
| `turn-end` | It raises `turn.end` |
| `compaction` | It raises `compact.before`, gives the answer to its summary, and raises `compact.after` |
| `transcript` | It names the file of the session's transcript in `transcript` |
| `skills` | It offers the `skills` of the resources to the agent |
| `task-list`, `status-line`, `background-agent`, `usage`, `instruction-file`, `path-rules` | What only an Adapter uses today |

| `does` | Means |
|---|---|
| `context-renewal` | It renews the context of a session itself, before that grows too large or its prompt cache ends |
| `usage` | It shows how full a context is, and what a session and an account have used |
| `work-view` | It shows the user the open Tasks and Notes itself, so no notice repeats them |

## Resources

`kalfa setup resources` reads a question on stdin, with the fields above alone, and answers with what to load and to set for a session in that folder.
Ask at each session start, and again when a file in `watch` changes.

```json
{ "protocol": 1,
  "modules": [{ "name": "planner", "title": "Tasks and notes" }],
  "events": { "session.start": {}, "command.before": { "matches": "push|hooksPath" }, "tool.after": { "fromTokens": 100000 } },
  "skills": [{ "name": "recall", "description": "Searches what kalfa remembers", "dir": "/opt/kalfa/modules/memory/skills/recall", "module": "memory" }],
  "rules": [{ "name": "kubernetes", "module": "infra", "paths": ["**/*.yaml"], "file": "/opt/kalfa/modules/infra/rules/kubernetes.md" }],
  "commands": { "allow": ["kalfa memory search *"], "ask": ["git clean *"], "deny": [] },
  "env": { "KALFA_HARNESS": "castro", "KALFA_HARNESS_SESSION": "01a2", "GIT_CONFIG_COUNT": "1" },
  "watch": ["/home/ana/.config/kalfa/config.yaml"],
  "notice": [] }
```

- **`events`** are the ones to raise.
  One that is not there needs no call, and one with conditions needs it only when a condition holds.
  They are those of the session that asks, by its `KALFA_AGENT_ROLE`: `file.before` is there for a main session alone.
  `matches` is a regular expression of JavaScript with the flag `u`, over the JSON text of the event that you would send.
  `fromTokens` is a size of the context; with both, either one is enough.
  `refuse` is a pattern like `matches`, for the events that kalfa has to judge: when one matches it and kalfa gives no answer, [refuse it yourself](#a-step-that-can-cause-a-payment).
- **`commands`** are patterns of one simple command, where `*` is any text: those that need no question, those that ask the user first, and those that are refused.
- **`env`** goes into the environment of every command that the agent runs.
  The guard on `git push` works through it, and a `kalfa` command finds the session by it.
- **`rules`** apply to some files only.
  Every other rule comes with the context of `session.start`.
- **`notice`** is for the user.

## Events

`kalfa setup event` reads one event on stdin and answers it on stdout.
The event has the fields above, `event`, and the fields of its row.
`transcript` is the file of the session's transcript, and `subagent` is `true` where the event comes from an agent inside the session.

| `event` | Raise it | Its fields |
|---|---|---|
| `session.start` | Before the first prompt of a session, and when its context starts anew | `source`: `startup`, `resume`, `clear`, `compact`, `fork` or `handoff`; `continues`: the session whose work this one goes on with |
| `prompt.submit` | When the user or a program sends a prompt, before the turn | `prompt`; `typed`: whether the user typed it |
| `command.before` | Before a shell command of the agent runs, by any tool that runs one | `command`; `tool`: the harness's name of the tool; `call`: its id of this call |
| `file.before` | Before the agent changes a file with a tool of the harness, one of a subagent too; not for a file in the harness's own folder, such as its settings or a plan draft | `path`, absolute; `tool`: the harness's name of it |
| `tool.before` | Before a tool of a MCP server runs, one that a subagent calls too | `tool`: its full name, `mcp__<server>__<tool>`; `input`, whole; `call`: the harness's id of this call |
| `question.before` | Before the agent asks the user a question with a tool of the harness; not for a question in its text | `tool`: the harness's name of it |
| `tool.after` | After a tool ran | `tool`; `durationMs`, without the wait for the user |
| `compact.before` | Before the context is summarised | `trigger`: `auto`, `manual`, or `handoff` where the agent writes it itself and another session goes on; `instructions` of the user |
| `compact.after` | Once there is a summary | `trigger`; `summary` |
| `turn.end` | When the agent has ended its turn; wait for no answer | |

```json
{ "protocol": 1, "harness": "castro", "can": ["context-injection", "command-block"], "does": ["context-renewal", "usage"],
  "cwd": "/work/shop", "sessionId": "01a2", "event": "session.start", "source": "startup" }
```

```json
{ "protocol": 1, "context": ["Open Tasks in this repository: ..."], "block": [], "quiet": false, "stop": [], "notice": [], "wake": ["prompt.submit"] }
```

- **`context`** is for the agent.
  That of `session.start` belongs into every request of the session, and that of another event goes along with it once.
  On `compact.before` it says what the summary has to keep.
- **`block`** refuses the prompt, the command, the change of the file, the call of the tool or the question, with the reason that the agent reads.
  With `quiet`, kalfa answered the prompt itself, so do not keep it.
- **`stop`** ends the turn, with the reason that the user reads.
- **`notice`** is for the user alone.
- **`summary`** says in one line what the context of `session.start` holds; leave it out where you show the Tasks yourself.
- **`wake`** names events that a Module waits for in this session.
  Raise the next one of each, also where `events` does not have it.

One call takes 90 to 180 ms.
A question that kalfa cannot read is answered with `{ "protocol": 1, "error": "..." }` and the exit code 1.
When kalfa fails or does not answer, tell the user and go on: no fault of kalfa stops a session, and it stops no step but those that `refuse` names.

### What a main session is refused

Where the session host starts workers, a main session of an Agent (`KALFA_AGENT_ROLE` is `main`) is refused work on a repository, and so are its subagents ([ADR 0005](adr/0005-agents.md#amendment-2026-12-31-a-main-session-is-refused-work)).
On `file.before` that is a change of a file in the work tree of a git repository.
On `command.before` it is `git commit`, `merge`, `rebase`, `cherry-pick`, `revert`, `am` and `push`, and `gh pr create` and `merge`.
A harness that does not raise `file.before` has the second half alone.

These get through, so do not count on the guard for them:

- a shell command that writes a file itself, such as `sed -i` or a redirect;
- `git pull` without `--ff-only`, and every other command of git and gh;
- a command in a script, in `bash -c`, in `eval` or behind an alias, and one whose words an expansion makes;
- a tool of the harness that is neither its shell nor one that changes files;
- work in a clone that lies in a temporary folder, its push too.

### A question of a part

A session whose work is a part of another one's asks that one, its owner, and not the user ([ADR 0005](adr/0005-agents.md#amendment-2026-12-31-a-part-asks-its-owner)).
So on `question.before` the question is refused, and the reason says the way: the question is the last paragraph of the turn, and the host brings it to the owner.
Only booster says today which session has an owner, in the field `owner` of `booster list -json`.
With another host, with no owner and with no answer from booster, the question goes to the user.
The event is among the resources for the roles `worker`, `orchestrator` and `request` alone.

### A step that can cause a payment

Every session is refused a step that can cause a payment, whatever its role, and so are its subagents ([ADR 0010](adr/0010-payment-guard.md)).
On `command.before` that is a shell command or a request with `curl` on kalfa's list, and on `tool.before` a tool of a MCP server on it.
One thing lets the step through: the [host](#the-question-about-a-payment) of the session says that the user typed a yes to the question for exactly this step.
kalfa then says nothing at all, so the harness still judges the step by its own rules.
Without a host, or with one that gives no valid answer, the user runs the step themself.

The line has to show what is bought.
So a payment that shares its line with something else, that stands in a loop, a pipe or a substitution, or that an expansion makes a part of is refused before the host is asked.
A `cd <folder> &&` before it is free, and a secret stays in a variable before the program or in a header of `curl`.

A payment behind a program that runs it is one too, for the programs of a closed list ([runners.ts](../src/core/payments/runners.ts)), such as `sudo`, `nice`, `caffeinate`, `op run`, `docker exec` and `ssh`.
So is one in a text for a shell: after `sh -c` and `eval`, in a heredoc or a here-string for a shell or `ssh`, and what `echo`, `printf` or a heredoc of `cat` writes into its pipe.
The question is then asked for the whole line.
Behind `xargs`, `parallel`, `watch`, `find -exec` and `fd -x` it is refused before the host is asked, since these can run it more than once and with words that the line does not show.

kalfa's own list ([own-steps.ts](../src/core/payments/own-steps.ts)) has what can buy at three providers of servers and domains, by a command, by `terraform apply` and by a web request.
The user adds more in the machine settings, and a repository in its `kalfa.yaml`, both in this form.
An entry only adds: none takes one of the others away.

```yaml
payments:
  commands:
    - { program: shopctl, words: [order, create], buys: an order at the shop }
    - { program: shopctl, words: [renew], flags: [--apply], unless: [--dry-run], buys: another year at the shop }
  requests:
    - { url: api.shop.example/v1/orders/*/pay, buys: an order at the shop }
  tools:
    - { tool: create_order, buys: an order at the shop }
```

`words` are the subcommands in their order, `flags` those without which nothing is bought, and `unless` those with one of which nothing is.
A `url` is the host and the path of a `POST`, where `*` is one part and `**` any number of them.
A `tool` is named without its server, which can have any name.

A guard that fails open is none, so a harness does its part.
It raises the event also where its user allowed the tool, it waits for the answer, and it refuses the step itself when `refuse` matches and no answer came.

The guard stops a mistake and no attack. These get through:

- a way to pay that is not on the list: a script, a program run by `go run` or by another name, a request made without `curl`, a shell that is not a POSIX one, and a new tool;
- a click in a page of the browser where the user is signed in, since the event shows a click and no price;
- what a cluster buys: a volume claim, a Service with a load balancer, a larger database, or a merge that Argo CD brings to it;
- a cost that comes later: storage, mail and calls that bill by use, and a size that grows by itself;
- a program outside an agent's session, such as CI, a timer or an automation, and a harness that raises no event before a tool;
- a line whose program an expansion names, or whose text for `sh -c`, `eval` or `ssh` it makes as a whole;
- a payment behind any other program that runs a command (`tmux send-keys`, `python -c`, `make`), and behind an alias or a function that an earlier call or a file of the shell made;
- a text that a shell reads from its input and that the line does not show there: a script or a file (`sh < plan.sh`), a download, and what a program other than `echo`, `printf` and `cat` writes into the pipe, or `printf` puts together from its arguments;
- a `$( … )` in the body of a heredoc that no shell reads;
- a file that the step reads, such as the body of a request (`-d @body.json`) or a saved plan of Terraform: the step names it and does not hold what is in it, so the file can change after the yes, and the question has to say what it holds;
- a step of the machine settings or of `kalfa.yaml` while that file cannot be read; kalfa's own list holds then, and each session start says so;
- an amount that the agent named wrongly in its question, since the guard compares the step and not the bill;
- an agent that means to get round it.

For these, no agent has a key that can buy, and a price by use has a limit at its provider.

## Host

A session host names itself to the sessions it starts with two variables: `KALFA_HOST`, its program, and `KALFA_SESSION`, its own id of the session.
kalfa then runs `<program> kalfa <verb>` with one JSON document on stdin, and reads one from stdout.
The program is one word on the PATH, or an absolute path.

| Verb | Asked | Answered |
|---|---|---|
| `sessions` | | `sessions`: each with `id`, `cwd`, and where they are known `name`, `agent`, `role`, `kind` (`agent` or `shell`), `state` (`idle`, `asking` or `working`) and `ended` |
| `start` | `cwd`, `prompt`, `env`, and `name` and `harness` where kalfa knows them | `id` |
| `prompt` | `id`, `text`, `when`: `ready` or `queued` | `taken`: whether the agent takes it; with `ready` and an agent that cannot take it now, `false` and `why` |
| `close` | `id`, once its turn has ended; `task` and `result`: what it worked on, and a line on it that the user should still see | |
| `retire` | `id`, whose work is over: `task` and `result`, its closed Task and a line on what came of it, or `request`, its request thread that is done or dropped | |
| `notify` | `text`, and where it belongs to one `session` or `agent`; `repository`, the project key of the closed Task that it reports | |
| `payment` | `session`, `call`, `step`: [the question about a payment](#the-question-about-a-payment) | `allowed`, and where it is `false`, `why` and `ask` |

- `start` sets the variables of `env` in the new session: `KALFA_AGENT` and `KALFA_AGENT_ROLE` are among them.
  Without `harness` it starts the one that the host uses.
- `sessions` gives back in `agent` and `role` what `start` was given in these two.
- `ended` in `sessions` says that the agent's program does not run now and the host keeps the session. kalfa takes it as asleep: a prompt starts it again.
- `queued` keeps the prompt until the agent can take it.
- `repository` tells two Tasks with one id apart, since an Agent can have several repositories. The end of a request has none.
- `retire` comes after the `notify` of the result, also for a Task whose finish line does not hold; `result` says so then.
  Keep the session until the user has seen the report, asleep if you like, and then end it, never before its turn has ended.
  Until then it takes prompts, and kalfa sends it no more work.
- A host without `retire` answers it with an error, and must not end the session.
  kalfa then sends `close` for a Task that holds and for a request, and nothing for a Task that does not hold, so that session stays open.
  After no answer in 20 seconds, or one that cannot be read, it sends no `close`, since the host can still have taken the `retire`.
- A verb that fails answers with `error` and an exit code other than 0.
  With `start` that says that no session started. After no answer in 20 seconds, or one that cannot be read, the session can still come.
  The next start of the same Task then looks for it in `sessions` for up to half a minute before it asks again: `kalfa agents worker` and `kalfa agents orchestrator`, with a Note or without one, and `kalfa agents continue`.
  The next nudge of a request thread looks for its request session in the same way.

A host can leave out a verb: it answers it with an error, and kalfa does without.
A question can get a new field at any time, so read what you know and leave the rest.
booster and Herdr came before this contract, and kalfa translates for them.

### The question about a payment

kalfa asks the host of the session before each [step that can cause a payment](#a-step-that-can-cause-a-payment), at the moment when the step would run.
booster gets the document as `booster payment take`, and another host as its verb `payment`.
Herdr is asked nothing, so there the user runs the step.

```json
{ "protocol": 1, "session": "01a2", "call": "toolu_01", "step": { "tool": "Bash", "cwd": "/work/shop", "input": { "command": "shopctl order create --plan small" } } }
```

```json
{ "allowed": false, "why": "The user typed no yes to this step.", "ask": "Ask with: booster payment ask …" }
```

- `step` is what is compared, whole: the tool, the folder and the command, or for a tool of a MCP server its full name and its whole `input`, without a folder.
- `allowed` is `true` only where the user typed a yes to the question for this very step, in a place where no agent can type.
  That yes is spent with the answer, so the same step asks again the next time.
  The same `call` gets the same answer, since a harness can run a hook twice for one call. A harness that names no call leaves it out.
- `why` and `ask` are one line each, for the agent. Leave out `ask` when there is nothing to ask now, such as while a question waits for the user.
- Both answers have the exit code 0. Every other exit code, an answer that cannot be read, and none in five seconds count as no yes.

## Data

A screen reads what the Modules hold with their own commands, each with `--json`, and changes it with them too.
kalfa's files change under a lock, and with a commit each, so a screen never writes them itself.

| For | Read | Change |
|---|---|---|
| Tasks | `kalfa planner task list --json`, `kalfa planner task show <id> --json` | `kalfa planner task start`, `update`, `close`, `reopen` |
| Notes | `kalfa planner note list --json`, `kalfa planner note show <id> --json` | `kalfa planner note apply` |
| Plans | `kalfa planner plan list --json` | the page itself |
| Rules | `kalfa rules list --json` | `kalfa rules add`, `change`, `remove` |
| Memory | `kalfa memory recent --json`, `kalfa memory list --json` | `kalfa memory add`, `undo`, and `move`, the user's answer when an origin changed |
| Modules | `kalfa setup modules --json` | `kalfa setup enable`, `disable` |
| Builds | `kalfa setup update state --json` | `kalfa setup update`, `try`, `back`, `follow` |

A Note and the Task that it became are one piece of work: `kalfa planner task start --note <id>` makes the Task and names it in the `task` of the Note in one step.
So show such a pair once, by its Task while that is open.
A Note is done on the user's word alone.
So it ends with a guided Task that the user closes, which is one closed outside an agent's shell, and stays open after a close by an agent until the user accepts the result.

`kalfa setup doctor --json` names under `watch` what to watch for a change: the settings, the Memory home, and which session has which Task.
One of them may not be there yet.
A field can be added at any time, so read what you know and leave the rest.

## Builds

A machine that follows `dev` runs the newest `develop` of kalfa, and one that follows `release`, the default, makes no builds ([ADR 0009](adr/0009-dev-builds.md)).
`kalfa setup update --json` brings the newest one.
It asks GitHub for at most ten seconds and answers in about two when nothing is new; a build with its trial takes one to three minutes, and never more than ten.
`try <branch>`, `back`, `follow <dev|release>` and `state` answer with the same document, and `state` only reads files of this machine.
The exit code is 0 whenever the document is printed; a wrong command line has none and exits 2.

```json
{ "schema": 2, "follows": "dev", "state": "held",
  "live": { "kind": "dev", "version": "0.4.0", "commit": "<40 digits>", "since": "2026-12-30T21:00:00.000Z", "program": "/home/me/.local/share/kalfa/app/dev-<12 digits>/dist/kalfa",
    "installed": [{ "name": "claude", "changes": ["skills: link …"] }] },
  "before": { "kind": "release", "version": "0.4.0", "since": "2026-12-29T09:00:00.000Z", "program": "/home/me/.local/share/kalfa/app/0.4.0/dist/kalfa" },
  "newest": "<40 digits>", "looked": "2026-12-30T22:00:00.000Z",
  "fell": { "commit": "<40 digits>", "at": "2026-12-30T21:30:00.000Z", "step": "memory", "reason": "…" } }
```

| `state` | The live build |
|---|---|
| `newest` | is the newest `develop`, or differs from it in pages alone |
| `held` | is an older one, because the newest fell or was taken back; `fell` says which and why |
| `trying` | is a try, which ends when its branch is in `develop`, or with `back` |
| `waiting` | is as it was: nobody has looked yet, or the last run did not come to its end (`reason`); the next one goes on |
| `offline` | is as it was: GitHub or the npm registry did not answer (`reason`) |
| `blocked` | is as it was, and a person has to act: `block` has the `kind` (`not-installed`, `program`, `settings`, `other`), the `reason`, a `way-out` and `since`, which stays the same while the same thing blocks |

- `live.since` is the time of the switch, so with `live.program` it says whether another build runs than before. After a switch read everything of kalfa again.
- `live.installed` has what `kalfa setup install` changed in each harness at that switch, which nobody was asked about.
- `fell.step` is `build`, `empty-home`, `memory` or `install`, and `back` when a person took the commit back. It stays until another build goes live, so tell a fall once, by its `at`.
- `busy` stands there while any process builds or tries a kalfa.
- `refused` has a `reason` and a `message` when `try` or `back` did not do what was asked: `follows-release`, `no-branch`, `in-develop`, `no-before` or `busy`.
- When the live kalfa answers nothing, `<before.program> setup update back` brings the version before.
- End the command with its whole process group, as you would npm. At no moment does half a build go live, and the next run finishes a switch that was cut off.

A new `kind`, `step` or `reason` can come at any time, and a new `state` raises `schema`.

## Import

`kalfa setup import` takes in what a program kept before its user had kalfa, as one document on stdin.
Each Task, rule, record and Note names its project by `folder`, its place on this machine, or by `project`, its key; without either it is for every project, which a Task cannot be.
What has an id that is there already stays as it is, so the same document can come again, and `--dry-run` says what would come and writes nothing.
What comes counts as the user's own word, also a Note that is `ready`, so an agent's shell is refused the import: the program runs it itself, after its user's yes.

```json
{ "protocol": 1, "from": "castro",
  "tasks": [{ "folder": "/work/shop", "id": "fix-login", "goal": "People get in again", "status": "open", "started": "2026-12-01T09:00:00Z",
    "updated": "2026-12-03T10:00:00Z", "branches": ["fix/login"], "steps": [{ "text": "Find it", "done": true }], "decisions": "", "questions": "", "files": "", "notes": "" }],
  "rules": [{ "id": "no-dashes", "text": "Write plain dashes\n\nThe user reads them in a terminal." }],
  "records": [{ "folder": "/work/shop", "id": "form-posts-twice", "summary": "The form posts twice on Enter", "body": "", "created": "2026-12-02T09:00:00Z" }],
  "notes": [{ "folder": "/work/shop", "id": "dark-mode", "title": "A dark mode", "words": "A dark mode, as on the phone", "state": "inbox", "made": "2026-12-02T09:00:00Z" }] }
```

- A Task that is `closed` has `closed`, its time, and `result`, what came of it.
- A rule loads in every session, so one that is longer than the limit loads in its first line, and the rest becomes a record of the same id.
- Rules and records come in one commit, so `kalfa memory undo` takes them back together.

## Check it

Use the environment for one session, then run `kalfa setup check <harness>`.
It shows what the harness said it can, which events came, which did not though a Module waits for them, and what kalfa refused.
`kalfa setup check --host <program>` asks a host for its sessions, and with `--start` it also starts one, prompts it and closes it again.
An environment is supported once its check passes.
