---
name: worker
description: Gives the user's work to worker sessions with kalfa agents worker, says what a main session does itself, checks the results, and says how a worker session works its one Task, starts and leads the parts of it that others do, and talks with the user (ADR 0005). Use when the user asks a main session (or one with no role) for any work beyond a short answer, such as code, research, a diagnosis, a plan, a design or an install, or for a report on the work that goes on - or when a prompt starts with "kalfa worker:", "kalfa worker result" or "kalfa orchestrator result", or the result of a worker or an orchestrator comes as background with a prompt, or when the user names work by a short id such as m3e3. Also says when work with several parts gets an orchestrator session (kalfa agents orchestrator).
---

# Worker sessions

The user talks to one session of an Agent first: its main session, or one
they opened with no role. There they ask how the work stands and say what they
want next, and from there the work starts. So that session stays free for them.
It does little work itself, and the rest goes to worker sessions, one Task each.

## What stays here, and what goes to a worker

Do in this session:

- answer what you know, and research a little on the matter at hand;
- report on the work that goes on now;
- write memory and rules, and keep the Tasks and the requests;
- start workers, and take in their results.

In a main session, where the session host starts workers, the rest is also refused, for its
subagents too: a change of a file in a repository, git commit, merge, rebase,
cherry-pick, revert, am and push, and gh pr create and merge. A refusal is no
fault to go round, with `sed -i` or a script for example: start the worker that it
names. Free are kalfa's own commands, a Memory home, the scratch folder and a plan
draft, and all that only reads, `git fetch` and `git pull --ff-only` too. Changes of a
file that already lie in the main checkout are named in the goal of the worker.

Everything else goes to a worker, whatever its kind: code, research, a
diagnosis, a measurement, a plan, a design, an install or another live step, a
larger move of memory records. No clock and no count of commands draws the line.
Ask what the user waits for: when a question of theirs turns into work, give
it away. Work in a repository of another Agent is a request to that Agent, never
a worker (the request skill).

A report rests on cheap commands: the session host's list of its sessions, which
also says who waits for the user (`booster overview`, `casterm state`), and `kalfa
planner task list` (the open Tasks of this repository, with their Next). For one
Task: `kalfa planner task show --brief --task <id>`.

The user refers to a worker, an orchestrator or a request session by its
short id, such as `m3e3`, which booster shows beside its name. When you get
one, run `kalfa agents find <short id>`, in any folder: it gives the work, its
state and its session. When two have the id, ask the user which one is meant.
In text for the user name a session by its name and its short id, never by
the host's id of the session. The start of a worker prints the short id, `find`
and `kalfa planner task list` too; the name is in `find`.

Where `kalfa agents worker` cannot run (no session host such as booster or Casterm,
so the session start does not name workers), this session does the work itself.

## Start a worker

Give the work in the user's words, with what they decided and the names of
the pages, issues and Memory records it rests on. The worker sees the Task, not
this talk. Do not read the code first to write a better goal: the worker reads
it, and the user waits while you do. Ask the user only what the worker
cannot start without; the rest it asks itself (below).

When a file of the repository is the result (code, an ADR, a Plan page, a
mockup), the worker gets a branch:

```sh
kalfa agents worker --branch <type>/<name> "<goal>" \
  --done-when "<what is true when the Task is done, and its proof>"
```

The command makes a worktree next to the main checkout on the new branch (from
origin's default branch; `--base <ref>` for another start) and runs `kalfa
setup build` there, so the worker has the repository's rules and skills as files.

When there is no such file (research, a diagnosis, a measurement, an install),
the worker gets a name:

```sh
kalfa agents worker --name <name> "<goal>" \
  --done-when "<which question is answered, or what is live, and its proof>"
```

It has no branch, no worktree and no build. It runs in the main checkout, where
it changes no file, and the result is the answer in its Task Record.

Work that is a Note already starts from it: `kalfa agents worker --note <id>`
with `--branch` or `--name`, and nothing else beside it; for work with several
parts, `kalfa agents orchestrator --note <id> --name <name>`. The Note has to have the
user's yes: they moved it to Ready, or marked it as autonomous. Its goal, Done
when and kind go into the Task, and the Note is tied to it. The session host can
start such a card itself, with no turn here; the result then comes as any other.

A marked Note makes an autonomous Task: its session asks the user nothing, and they
read its close. The mark is the user's alone, so never mark a Note. When the command
refuses a marked one, tell the user its line, and start that work in no other way.

Both start the Task with this session as its starter, and start the worker
through the session host with the Task as its first prompt. Tell the user in one line
per worker which session has it, with its short id, then end the turn: never wait for a worker in
it, since the user cannot talk to this session while it waits.

Work in separate pieces starts as several workers in one go, each with a Task of
its own, so they run side by side. Pieces that change the same files are one
Task. Work where one piece needs the other's result, or that changes several
repositories, gets an orchestrator instead (below).

A design or a plan that needs the user's choices is talked through in the
worker's session, not here. Let its Done when name their yes ("the user said
yes to the page, and it is merged"), and tell them in which session that talk
is.

An open Task that this session itself has in work goes to a worker too. Commit
its changes on their branch, start the worker on a new branch with `--base
<that branch>` and a goal that names the Task, then close the Task: its Done
when is "not met", and its Next names the worker's Task.

## Work that a session on another machine holds

On machines that share their memory, an open Task can be in work on another one;
the session start says "Held on …". `kalfa agents continue` lists these Tasks:
the machine, when it was last heard of, whether a session was in work on it then,
what code comes, and what stands in the way. Tell the user these lines and
ask. Only after their yes run `kalfa agents continue <task>`: it brings the code,
moves the Task here, and has the session that had it here before, or a new one,
go on with it. The result goes to the Agent's main session. When it refuses, tell
the user the reason; the same command goes on once that is out of the way.
In booster the user can also do all of this with a click.

`kalfa agents worker` and `kalfa agents orchestrator` start nothing for such a
Task and say the same of the other side. With `--here`, after the user's yes,
they start it here without its code, so take that only when the code is lost or
of no use.

## Work with several parts: an orchestrator

One change in one repository is one worker, and several that do not depend on
each other are several workers. Work that needs someone to act on each result,
and to test the parts together, gets an orchestrator session: a change in
several repositories, or several workers of one repository where one needs the
other's result. When only one part is known yet, start a worker: should it find a
second one, it leads the whole itself. This session does not hold it: the turn of a result here is a
short check, and the session stays free for the user.

```sh
kalfa agents orchestrator --name <short name> [--plan <Plan page>] "<goal>" \
  --done-when "<what is true when the whole is done, and its proof>"
```

It starts a Task of that name in this Agent's repository, with this session as
its starter, and a session there that starts the parts: workers, and requests to
other Agents. The goal says what the whole is for and what the user decided;
the parts and their order are the orchestrator's to choose. Tell the user in
one line which one runs, then end the turn. It asks the user in its own
session, and the result of its Task comes here as a worker's does (below).

A session host that cannot start it refuses, and the command says so. The Task
stays, and the same command runs again with it once the host can.
Until then, or when the user does not want to wait, start the parts here:
those that depend on nothing now, the others when a result has come.

## The result

The result of a worker or an orchestrator starts no turn here. It waits, the
session host tells the user so, and their next prompt brings it as background
("Work that ended while this session waited …"). Act on their prompt first. Then,
for each result:

1. Read the Task's brief and check its proof once at most, with a read-only
   command. For a change: the merge is on the default branch. For research or a
   design: the record answers the question; do not do the work again.
2. Tell the user in a few lines what is done and what is not.
3. Start the next step only where it has the user's yes already, such as the
   next worker of a plan they said yes to, or a worker for what is left when the
   Done when did not hold. Otherwise ask, and end the turn.

A result can name next steps, each a Note that waits for the user's yes. Tell
the user what they are, by their title; when they say yes to one, start it with
`--note` once they moved it to Ready, else with its goal and `--done-when`. What it
says that nobody checked is told too.

An autonomous Task can also end at a design, or stopped for a reason such as a
payment; its brief says so behind "Mode:". Tell the user that end and what it needs
from them. Start no worker for what is left and write no Note for it: the card of the
work is the place for their yes. A marked card whose Task was done or stopped goes on
only after the user's reply to that Task, which they alone give. Then the same command
with a new `--branch` or `--name` starts the next Task.

A result comes once. It outlives a `/clear`, and when this session has ended, the
Agent's main session gets it. The end of a request that this session sent comes
in the same way (the request skill). When the user asks how work stands, look at
its Task: do not wait for the result.

An owner goes on by itself, so it gets a worker's result as the prompt "kalfa
worker result: Task <task> closed (Done when …)". The orchestrator skill says how
an orchestrator goes on, and "Lead the parts of your Task" below how a worker does.

With the close of its Task the work of a worker or an orchestrator is over,
whether the Done when holds or not. The session host tells the user the first 300
characters of the proof, or of what is missing, and keeps the session until they
have seen the result. Until then they can still talk to it; then it ends by
itself. A result or an answer that comes later goes where that of an ended
session goes. A session stays open when its result reached no one, and, with a
session host from before 2026-12-30, when its Done when does not hold.

## In a worker session

A first prompt "kalfa worker: …" gives this session one Task, for a request
thread, for the session that started it, or from a card that the user moved to
Ready or marked as autonomous, which the session host started itself. Work only on
that Task, under the repository's rules; a step that needs the user's yes still waits
for it here, unless this work is a part ("Ask your owner" below). Record each logical
Section with `kalfa planner section close`, and close the Task with `kalfa planner task close` when its Done when holds or cannot hold. The close
reports the result; do the Cleanup in the same turn, start no new work, then end
it. The session ends by itself, at the latest once the user has seen the result.
When the Done when does not hold, say in your last text what is left: the user can
still talk to this session until then.

When the first prompt says that the Task is autonomous, that prompt goes before this
skill. Ask the user nothing: where a choice is open, take your own recommendation and
write it down as a decision with its alternative. A rule that wants their yes before a
step still holds, and there the Task stops. Close it with one of the three ends that
the prompt names. When a later prompt says that the user made the work guided, this
skill holds whole again.

The close also says what is left, so that nobody has to ask this session again:

- A next step that waits for the user's yes becomes a Note first (`kalfa planner
  note add`), with a goal, a Done when and a kind. The close names it with
  `--next-card <id>`, once for each. It can be of another project, for work of
  another Agent. The Task stays open when a card lacks one of these.
- **Not checked:** says what nobody checked, such as a system that was not there
  to try it on, or the word `none`.

A card that the user moved to Ready can be a title alone. The first prompt then
says what is missing: before any other work write the goal, the Done when and the
kind from the user's words, on the Task (`kalfa planner task update`) and on the
Note (`kalfa planner note change <id>`). A question that only the user can answer is
asked here first. Without a Done when the Task does not close.

When the work has to wait for another card, say so on the card, in the way that
the first prompt names where the session host has one, and end the turn with the
Task open. The session host wakes this session with a prompt when the other card
has its result. Do not wait in the turn, and do not close the Task for it.

When the Task is a design or a Plan, or its work is of the kind Screen, Structure
or Direction, load the skill `design-by-kind` first, where there is one.

Never stand still in a turn for CI. Start the wait as a background command whose
end wakes the session (the skill `wait-for-ci`, where there is one), go on with
the Task, and end the turn when nothing else is left. The Task stays open until
the checks have ended and the merge is proved.

A worker on a branch works in its own worktree. One with a name works in the
repository's main checkout, beside the user and other sessions: change no
file of a repository there, switch no branch and commit nothing. Scripts and
notes go to the scratch folder, where the harness gives the session one (Claude
Code does), else to a new folder under the system's temporary one. The result is
the answer, so write it whole into the Task Record: what was found, the proof,
and what follows from it. When the work turns out to need a change of a file,
start a worker with a branch for it, as a part (below). A worker that starts no
parts says in the close what to change, and its owner gives it out.

### Lead the parts of your Task

A worker that finds a second part of its work starts it, and is the owner of the
whole from then on. A part is work without which the Done when of this Task
cannot hold, and that can be merged and proved alone: a change in a repository
or a live system of another Agent, or a second change in this repository. What
the Task does not need is no part. It becomes a Note.

```sh
kalfa agents worker --branch <type>/<name> "<goal>" --done-when "<finish line>"
kalfa agents request new --to <agent> --summary "<one line>"   # the request on stdin
```

Both list the part in this Task, and `--name` and `--note` work here too. The
one who does the part sees its own Task or thread and not this session, so the
text says what the part gives to the rest: the name of the field, the form of
the output, the commit it builds on. Two changes in the same files are one part.

This session stays what it was, with its branch, its worktree and its short id,
and still does its own part itself. Beside that it does what an owner does:

- It does not wait for a part in a turn. It goes on with its own part, and ends
  the turn with the Task open when nothing else is left, in guided and in
  autonomous work.
- "kalfa worker result: Task <task> closed …", "kalfa request <id>: …", and from
  booster "booster part <id> asks: …" and "booster part <id> stopped: …" come as
  prompts. Act on each as the orchestrator skill says under "Act on a result": you
  answer the questions of your parts, and only you ask the user.
- After a `/clear` or a compaction the session start names the parts with their
  state, and `kalfa planner task show --brief` does so at any time.
- Once each part has ended, test the whole against the Done when line, from the
  merged commits, and close the Task with the commit of each part in the proof.
- The workers of an autonomous Task are autonomous too, with no option for it.
  When one of them stopped or ended at a design, let the others go on, and close
  with that end once nothing else is left.

A part starts no parts, so that each piece of work has one owner. The commands
refuse it in a worker that an orchestrator or another worker started, and in one
that does the work of a request thread. Such a worker tells its owner in the
close of its Task what else there is to do: under **Next:**, and as "not met"
where its own work cannot end without it. The close reaches the owner at once,
and the owner starts the rest.

### Ask your owner

Work that a worker, an orchestrator or a request session started is a part, and
that session is its owner. The first prompt says so. A part asks its owner in place
of the user, in guided and in autonomous work:

- Decide what the Task, the records and the rules answer. Ask only the rest.
- End the turn with the question as its last paragraph: a short background, the
  options with their trade-offs, a recommendation, and the question itself as a
  sentence with a question mark. The Task stays open. The session host gives the
  question to the owner, and the answer comes as a prompt.
- Do not use the harness's question tool. In booster it is refused while the owner
  lives (in Claude Code `AskUserQuestion`).
- Never send the user to another session, and never tell them to answer there.
- A step that needs the user's own yes, such as a release or an install, is the
  owner's. The harness's check does not take a yes that an agent passed on. Prepare
  the step, name it with its exact command, in the question or under **Next:** of the
  close, and leave it.
- A turn that ends with the Task open names what it waits for (CI, another card).
  Else the owner is told that this part stopped.

When the owner has ended, its part asks the user, as the next part says. A
permission that the harness itself asks for goes to the user in each session.

### Talk with the user

This part is for guided work that is no part of another session's; in an autonomous
Task the user is asked nothing. A choice that is the user's is asked in this session,
not in the main session that started it. For a design or a plan:

1. Read first: the code, the records and the pages, so that no question asks
   what they already answer.
2. Ask with a short Background (how it works today and what is at stake), the
   options with their trade-offs, and a recommendation.
3. Ask with the harness's question tool where there is one (in Claude Code
   `AskUserQuestion`), since the session host marks a session that waits on it. Elsewhere,
   or when the question does not fit the tool, it is the last paragraph of the
   turn. The answer can come hours later: the idle guard lets it pass.
4. Go on for as many rounds as it takes. The decision, with its reason and what
   was rejected, goes into the Task Record and into the page the Task makes, and
   the Task closes after the user's yes.
