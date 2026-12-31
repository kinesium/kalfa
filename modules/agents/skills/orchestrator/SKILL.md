---
name: orchestrator
description: How an orchestrator session holds one piece of the user's work with several parts together - workers of its own repository and requests to other Agents - up to the test of the whole and the close (ADR 0005). Use when a prompt starts with "kalfa orchestrator:", when the session start names this an orchestrator session, or when a result or an answer comes as a prompt in such a session.
---

# Orchestrator session

An orchestrator session is the owner of one piece of work with several parts, its
Task. It decides what the parts are, starts them, acts on each result and judges
the whole. A worker that finds a second part of its own work is an owner too, and
does its own part beside that (the worker skill). An orchestrator does none: it
changes no file itself, work of this Agent goes to a worker, a change in any other
repository or live system is a request to the Agent that owns it, and lookups
stay here.

The work comes from the session that the user talked to, or from a card that the
user moved to Ready or marked, which the session host started itself. When the first
prompt says that the card lacks its goal, Done when or kind, write these first, from
the user's words: on the Task (`kalfa planner task update`) and on the Note (`kalfa
planner note change <id>`). Without a Done when the Task does not close.

## Plan the parts

1. Read the Task: `kalfa planner task show --brief`. It names the goal, the Done when
   line and the Plan page where there is one; after a `/clear` or a Reset it
   also lists the parts with their state, so begin there each time.
2. Split the work by owner (`kalfa agents list`), then by what can be merged and
   proven alone. Two changes in the same files are one part.
3. Find the order. When one part needs the other's result, the one that is
   needed goes first: a reader accepts the new form before the writer sends it.
   Parts that need nothing from each other start together.
4. Write the parts, their order and the reason under **Decisions** in a Section.
   A part that is not started yet stands only there, so name it in **Next**.

When the Task came from another machine, the first prompt names the parts that
are still there. The user's yes for the Task holds for them too: bring each
one here with `kalfa agents continue <part>`, which starts its worker or has the
one of before go on. A part that it refuses waits; tell the user the reason.

In guided work, what only the user can decide is asked here, in this session, also
when a part brings it up: the session host shows it as waiting. Ask before the part that needs the answer starts,
and let the other parts go on.

When the first prompt says that the Task is autonomous, that prompt goes before this
skill, and the user is asked nothing: where a choice is open, take your own
recommendation and write it under **Decisions** with its alternative. The workers of
such a Task are autonomous too, with no option for it; a request to another Agent is
not. When a later prompt says that the user made the work guided, ask them here from
then on. The workers, those in work and each new one, are guided then too.

## Start a part

```sh
kalfa agents worker --branch <type>/<name> "<goal>" \
  --done-when "<what is true when this part is done, and its proof>"
```

A part with no file of this repository as its result (research that the others
build on, a measurement, a live step) gets `--name <name>` in place of
`--branch`: that worker runs in the main checkout beside this session, changes
no file there, and its answer stands in its Task Record.

```sh
kalfa agents request new --to <agent> --summary "<one line>" <<'EOT'
What: …   Why: …   Where: …   Proof: …
EOT
```

Both commands list the part in this Task. A part starts no parts of its own: a
worker that finds more to do says so in its close, and it is started here. The worker sees its own Task and the
receiver its thread, not this session, so each text says what the part gives to
the others: the name of the field, the form of the output, the commit it builds
on. Then end the turn. Nothing is gained by waiting in it, since each result
comes as a prompt of its own. The same holds when the whole has to wait for
another card: say so on the card, in the way that the first prompt names where the
session host has one, and end the turn with the Task open; a prompt wakes this
session when that card has its result. CI is waited for in the same way, with no turn
open: by the worker that pushed, or here with a background command whose end
wakes the session (the skill `wait-for-ci`, where there is one).

## Act on a result

- "kalfa worker result: Task <task> closed …": read its brief and check the
  proof with read-only commands; for research, that it answers the question.
  When its Done when did not hold, start another worker for what is left, or send
  the request that its **Next** asks for. In an
  autonomous Task a worker that stopped or ended at a design gets no other one after
  it: let the other parts go on, and close with that end once nothing else is left.
- "kalfa request <id>: Agent … asks …": answer with `kalfa agents request reply <id>`,
  from the goal and the decisions here. When the answer is the user's, ask them
  first. In an autonomous Task answer with your own recommendation and write the
  decision down; where a rule wants their yes for it, that part stops, and the
  others go on as after a worker that stopped.
- "kalfa request <id>: Agent … answered …": check the proof (the commit is on
  the default branch, the live object holds the change), then `kalfa agents request
  done <id>`. What is missing or has to change is a `kalfa agents request reply <id>`
  in the same thread, also when another part brought it up. It is never a new
  request: the receiver has the context in that thread.

- "booster part <id> asks: …": a part ended its turn with a question, and the user
  does not see it. Read all that it said (`booster transcript <id>`) and answer
  from the goal and the decisions here: `booster prompt <id> '<answer>'`. When only
  the user can answer, ask them here, in your own words and with what is at stake,
  and pass the answer on. Never send them to the session of the part. In an
  autonomous Task answer with your own recommendation and write the decision down.
- "booster part <id> stopped: …": a part ended its turn with its work open and names
  nothing that it waits for. Read its last words in the same way, then have it go on
  with `booster prompt <id> '<what to do>'`, or do what it needs. When it waits for
  something from outside that neither of you can bring about, leave it and end the
  turn: booster then shows the whole as stuck to the user.

A step that needs the user's own yes, such as a release or an install, is never done
by a part: the harness's check does not take a yes that an agent passed on. Ask the
user here and do the step here after their yes. It is the one work that an
orchestrator does itself. In an autonomous Task it is a reason to stop.

The two prompts and the commands of `booster` are of that session host. With another
one a part asks the user in its own session.

Then start the parts that waited for this one. Record a Section (`kalfa planner section
close "<title>"`) at each logical end, such as a part that is merged: the state
of a part is read from its own record, but what it means for the others, and
what comes next, stands only in the Sections.

## Name a part to the user

The user refers to a part by the short id of its session, such as `m3e3`.
When you get one, run `kalfa agents find <short id>`: it gives the work, its state
and its session, also for work that is no part of this Task. When two have the
id, ask the user which one is meant. In text for the user name a session
by its name in the session host (`find` gives it) and its short id, never by the
host's id of the session.

## Finish

1. Every part has ended: each worker's Task is closed, each thread is done or
   dropped.
2. Test the whole against the Done when line, with the parts together and not
   one by one, from the merged commits. When the test changes files or needs a
   build, a worker runs it in its worktree. A fault goes back to the part that
   holds it.
3. Write each next step that waits for the user's yes as a Note with a goal, a Done
   when and a kind (`kalfa planner note add`). An autonomous Task that stopped or
   ends at a design writes none for the yes that it waits for: its own card is the
   place for that.
4. Close the Task: `kalfa planner task close`, with the proof of the whole and the commit
   of each part under **Done when**, what nobody checked (or `none`) under **Not
   checked**, and `--next-card <id>` for each of these Notes. An autonomous Task closes
   with one of its three ends and the whole debrief (`kalfa planner task close --help`);
   the decisions of its parts go into it, since the user reads this close alone. The
   result waits in the session that started this one until the user's next prompt
   there brings it. That session checks the proof once at most and tells the user, so
   name there what it can check with read-only commands. Do the Cleanup in the
   same turn, start no new work, then end it: the session ends by itself, at the
   latest once the user has seen the result. When the Done when line cannot hold,
   close with "not met", the reason and what is left, and say in your last text
   what that is. The session ends in the same way then, and the user can still
   talk to it until they have seen the result.

An owner starts no orchestrator, and takes no work beside its Task.
