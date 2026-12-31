---
status: accepted
date: 2026-12-10
---

# Agents: one per repository, with its sessions; request threads between Agents

The Operator's projects form one ecosystem of about ten repositories, and each
project owns its work: cloud-infra owns all infrastructure, kalfa owns the
agent's tooling, and each app owns its code. An agent that met another
project's work wrote a brief for that project's owner and told the Operator,
who copied it into a session of the owner by hand. On 2026-12-09 the alarmi-mk
agent wrote such a brief for a database on the cluster, and the Operator pasted
it into a cloud-infra session. Context is also bound to the folder a session
starts in: kalfa loads the Personal layer and the layer of that repository
only, so the knowledge that keeps the apps alike (the stack, the conventions,
the Operator's preferences) is either repeated in each app or given again at
the start of each one.

The work is organised as Agents instead: each one owns a repository and the
context to work in it, and work that belongs to another Agent goes to it as a
request it answers by itself.

**An Agent has one repository, the live systems it owns and its sessions.** The
repository is its store: it holds the Agent's context, which is its instruction
file, its Rule pack, its Plans and ADRs, and the Project layer of its key in the
Memory home, and it is where the Agent works, in the main checkout and in
worktrees. The live systems it owns (the cluster, DNS, Secrets, mail) count the
same way. Each repository in booster's Project list has an Agent of its own, a
new one from the day it joins the list, and no Agent owns two; a folder outside
the list is free to any Agent. The Infra Agent is cloud-infra with the live
systems above; kalfa, booster, symbiosis and every app, such as alarmi-mk, doma
and pult, are an Agent each.

An Agent has the name of its repository's Project in booster, in lower case,
since that is the name the Operator already sees. Infra keeps its name, which
the threads and the records carry. The last part of the project key would need
no booster, but it was rejected because a key may hold a dot, which an Agent's
name refuses, and because it would rename Infra. A name for the subject of the
work, as Infra is one, was rejected as one more name to learn per repository.

As first decided there were three Agents. Infra was the same as now. Kalfa owned
kalfa, booster and symbiosis, because the agent tools change together (the Reset
needed a new booster command). Work owned every app, as the one full-stack
developer of all of them, and had a separate store repository for what the apps
share. One Agent per repository was rejected then, because an Agent per app
would learn the Operator's practices once per app. Since 2026-12-12 (amended, the
Operator's choice after the first days of use) every repository has its own, for
three reasons. The name of an Agent then says what the work is about, which a
name over several repositories does not. The request threads already carry work
between Agents, so two repositories need no common owner to change together.
And a main session loads only the layer of the folder it runs in, so the Work
main session planned an app without that app's records, Plans and Tasks, and the
Kalfa one planned booster without booster's. The reason against it is met in
another way: the practices that the apps share go to the Personal layer, which
every session loads, a new app's too, so they are still learned once. The Work
Agent and its store end.

This has a price. A change across all apps becomes one request per app, where
one Agent could make them all. A change in kalfa and booster together needs a
request from one to the other. The app practices also reach sessions that work
on no app, so a practice that holds only for some work is written as a rule for
matching files or as a skill, which load only there (ADR 0003).

Agents as roles with no ownership were rejected because an Agent could then
change any repository without its owner's context, and a request between Agents
would have no reason.

**The registry is one private file.** It names each Agent, its repository by
project key and its live systems, and it lives in the Memory home, not in a
repository, since every project repository is public. A machine with a sync list
has one in each of its two homes (ADR 0004). kalfa reports a repository
in the Project list with no owner or with two. The registry gives an Agent one
repository key, its store. Until 2026-12-13 it could list further ones; one that
still does is refused, and the message says what to do.

**A session loads the Personal layer and the layer of its Agent's repository.**
The session's Agent is the owner of the repository it runs in, or the Agent its
session host names for a session in a free folder, which then loads the layer of
that Agent's repository beside the folder's own, if that is a repository too. No
new kind of layer is needed, because the repository's Project layer is the
Agent's layer. While an Agent owned several repositories, its store's layer
loaded in each of them between the two, and `kalfa build` wrote the Agent's Rule
pack into each beside the repository's own. With one repository per Agent the two
are the same, so a build writes one Rule pack and removes what an earlier one
left of the other (built 2026-12-13). Only a session in a free folder still has a
layer from elsewhere: the rules of its Agent load there from the session report,
since no build writes them into a folder the Agent does not own, and `--layer
agent` is how it writes to that layer. In the Cleanup a finding about one
repository goes to that repository's layer, and one that holds for several, such
as a practice of every app, to the Personal layer.

**An Agent's main session is the Operator's first interface.** It starts in the
Agent's repository. The Operator talks to it first: there they get a general
report on the work that goes on and talk about what comes next, and from there
workers start. So it stays free for them and does little work itself: it answers
what it knows, researches a little on the matter at hand, writes memory and
rules and keeps the Tasks and the requests. Everything else goes to a worker
session, whatever its kind: code, research, a diagnosis, a plan, a design, an
install. It passes on the Operator's words and decisions and does not read the
code first to write a better goal, since the worker reads it anyway. Separate
pieces start as separate workers that run side by side, and the main session
ends its turn after the start instead of waiting for them. Since 2026-12-31 an Agent
[can have several](#amendment-2026-12-31-an-agent-has-several-main-sessions), each of them
in this way, and what they were only told before
[is refused there](#amendment-2026-12-31-a-main-session-is-refused-work).

The line moved twice. At first the main session still did a change of a few
steps itself, and the Operator could not start a new task while it did. Since
2026-12-12 every change of a repository went to a worker, also a small one,
which costs a worktree and a new session and buys one that answers at once. But
the main session kept lookups, decisions, plans and design talk, with nothing
that said how large one may get, so it still did whole investigations in its own
turn while the Operator waited. Since 2026-12-14 (amended, the Operator's choice)
the kind of work no longer decides, and neither does a number. A limit in time
or in commands, or a reminder in a turn that runs long, was rejected: the session
would count instead of judge, and a little research on the matter at hand is part
of the talk. A background subagent of the main session would also leave it free,
but it was rejected because the Operator can neither see it nor talk to it, and
it leaves no Task Record.

The talk on a design or a plan is in the worker's own session. The worker reads
first, then asks with the background, the options and a recommendation, for as
many rounds as it takes; its Done when names the Operator's yes, and the decision
ends in its Task Record and its page. To keep that talk in the main session was
rejected: the reading behind each answer would take the session from the
Operator again, and two designs could not go on side by side. The price is that
the Operator changes sessions, so the main session says in which one the talk
is. A worker asks with the harness's question tool where there is one, since the
session host can mark a session that waits on it: today that is Claude Code's
tool and booster. Elsewhere the question is the last text of the turn. An answer
that comes after hours passes the idle guard, which otherwise stops the first
request of a large session past the prompt cache: in every session that waits
for the Operator's words their prompt and their answer pass, and in a request
session they do not.

From 2026-12-13 to 2026-12-30 the result of work that the main session started
reached it as a prompt, as the next paragraphs say. Since then it [starts no turn
there](#amendment-2026-12-30-a-report-starts-no-turn).

The result of work that the main session started reaches it as a prompt of its
own: a worker's, an orchestrator's, and the end of a request it sent, done or
dropped. The session host types that prompt once the session is free: its agent
is idle, its input is empty and nobody has typed for a moment, so the prompt
never joins or sends a text the Operator is writing. Nothing else is typed into
the main session. The questions and answers of its request go to a request
session of the asking side. Auto mode still resets it, since that is the
session's own upkeep.

This was decided three times, each time by the Operator. At first a worker's
result was typed, which started a turn they had not asked for and took the
session from them while it ran. Since 2026-12-12 nothing was typed, and every
result waited for their next prompt. On the next day a worker was done for a
while before the Operator came back and asked whether it had finished, and they
wanted the session to go on by itself instead of waiting to be asked. So results
are typed again (amended 2026-12-13), a worker's first and the other two a few
hours later, since the reason is the same for all three. Now they come only into
a free session, and the turn is kept short: the session tells the Operator in a
few lines and starts the next step only where they approved it already;
otherwise it asks. Before that it reads the record of a closed Task and checks
its proof once at most: that a change is merged, or that research or a design
answers the question, with no repeat of the work. A done request was checked by
the asking side already, and a dropped one gives its reason. The price is a turn
that starts without the Operator. A message they send during it waits until it
ends, and a main session past the prompt cache reads its whole context again for
it. A session that ends the work itself gets no prompt for it, since it knows
the result.

Each result is a file of its own in the machine's cache, named by the Agent and
by the session host's id of the session that started the work (built
2026-12-13). That id outlives a `/clear` and a restart of booster's core, and a
closing worker knows no other; a wake marker, which makes the prompt hook run
once, was rejected as the place because its name holds the harness's id. A
result goes to the session it names, or to the Agent's main session when that
one no longer lives. For one that waits this is decided when a prompt comes and
not when the work ends, so a session that ends in between loses nothing. Only a
prompt brings a result. What a session start gives is gone when the session is
cleared before its first turn, and the session report already takes most of what
Claude Code reads of one hook, so the start only tells the Operator that results
wait. A result is removed once the harness has the hook's output: a prompt that
the idle guard holds does not use it up, and what finds no room comes with the
prompt after. A harness without a hook for prompts brings none that waits, and
the Task Record or the thread still holds the work.

The file is also what makes a typed result come once. It is left before the
prompt is sent, and the prompt names it. When the Operator writes first, their
prompt brings the result as background and the file goes; the prompt that was
still in booster's queue then finds no file, and the hook ends it before a turn
starts. The hook stops that prompt and does not block it. Claude Code puts the
text of a blocked prompt back into its input, where it is unsent text to
booster, and every further prompt in the queue waited until someone cleared it
(seen with both programs on 2026-12-13). A stopped prompt stays in the
conversation with the reason, and the next one follows. To leave the result out
of the Operator's prompt and let only its own prompt bring it would need no such
step, but it was rejected because it costs a second turn for what the first one
can say. When no session lives to take the prompt, or booster refuses it, the
result waits and comes as background with the next prompt.

The main session also checks the proof of a single worker, in the turn its
result starts. A short session that kalfa starts at each close would check with
fresh eyes, but it was rejected because it costs a session start per Task, also
for the smallest.

An Operator who sends no prompt for hours learns of a result that waits from
booster: a desktop notice that stays until they have seen it, and a mark on the
Agent. Nothing booster had before reached them: its Activity feed lists a closed
Task only for the Agent on the screen, and its notice of an ended turn is
withdrawn when the session ends, so the one of a finished worker goes away with
it. So kalfa tells booster of each result that waits once it has left it (built
2026-12-13), with the Agent and the session it is kept under and one line that
says what ended and whether its Done when holds; booster finds the receiver from
the two by the same rule as kalfa. A result that booster took as a prompt gets
no such notice: the bar over the session says that a prompt waits, and the end
of its turn makes booster's own notice. The result never depends on the notice:
when booster does not run or does not know the command, the close says that no
notice came. A message to the phone would also reach an Operator away from the
machine, but it needs a sender and a choice of what is worth one, so it comes
only if the notice proves too little.

A session with no role that the Operator opened in an Agent's repository works
the same way, since the Operator talks to it too. Both do so only in a session
of the host that starts workers and with the requests Module on
(`src/core/delegation.ts`): elsewhere `kalfa worker` cannot run, so the session
start says nothing of workers and the session does the work itself. After a Reset
such a session goes on by giving the work its Next names to a worker, while a
worker goes on with its own Task. The rule is text at the session start and in
the worker skill; no guard refuses an edit.

**Only the main sessions of the repositories in use are always live** (amended
2026-12-12, the Operator's choice). A repository is in use from the time the
Operator opens its Agent's main session until they close it. The session host
(booster) resumes such a session when it starts and starts it again when it
exits; the others start when the Operator opens them. As first decided every
Agent's main session was always live. A live session costs about 160 MB of
memory (the mean of 15 on 2026-12-10) and saves no tokens, since an idle session
past the prompt cache costs the same on its next prompt as a resumed one; what
it buys is an answer at once and an Agent the Operator can see. With an Agent
per repository that would be about ten sessions, most of them for repositories
where nothing happens. The price is that the first prompt to a quiet Agent waits
for a session start. No request waits for it, since a request reaches an Agent
without a main session through the sessions of its thread.

Which main sessions stay live is kept in no list of its own: booster already
saves its live sessions with their Agent and role and resumes them when it
starts. After a lost session file, or on a new machine, the Operator opens them
again. Names in booster's settings were rejected as one more list to keep, and a
mark in the registry because the registry says who owns what on every machine,
while the live sessions are a matter of one machine's memory.

**Each request thread has sessions of its own.** As first decided, the main
session also received requests, answered what it could and gave larger work as
kalfa Tasks to worker sessions. In use the Operator works in the main session
too, and booster keeps a nudge until the agent's turn ends, so a request was
taken in the context of unrelated work: on 2026-12-11 the Infra main session took
a hosting request in the context of other work the Operator did there. Since then
(amended 2026-12-11, the Operator's choice) a nudge goes to a live session on the
thread for its side (the asking session or the one that took it, unless the
Operator talks to it, then the request session kalfa started for that side); when
none lives, kalfa starts a new request session (role `request`) in the Agent's
repository with the nudge as its first prompt and records it in the thread. A
request session works only its side of its thread: as the receiver it takes the
thread, answers what it can and gives larger work to worker sessions; as the
asker it answers a question or checks an answer. It still does a small request
itself, because the Operator does not wait for it. When the thread is done or
dropped, kalfa tells booster that the work of its request sessions is over; none
ends before its turn has, so a session may end the thread itself, and the asking
session goes on. Until 2026-12-30 booster ended them with that turn
(`booster close -idle`); since then it keeps them until the Operator has seen how
the request ended, as it does with a worker (below). A main session's start lists the Agent's threads for the
Operator's view only. A new session loads only the session start, so a request
costs less than in a main session that has collected unrelated work; an open
thread costs one more live session until it ends. Two request sessions may work
in the main checkout at once; larger work goes to workers in their own worktrees.
The state lives in the request threads and Task Records, so a session resets at
logical points like any session in Auto mode and loses nothing; a request
session's start names the threads it is on.

**A worker session does one Task.** Where the result is a file of the
repository, it works in its own worktree next to the repository, on its Task's
branch, so it never changes a checkout that the Operator or another session
works in. Work with no such file (research, a diagnosis, a measurement, a live
step) gives its worker a name instead (`--name`, added 2026-12-14): no branch,
no worktree and no build. That worker runs in the main checkout, where it
changes no file, and its result is the answer in its Task Record. A branch for
each worker would have kept one form, but it was rejected: nothing would be
committed there, and each one would leave a branch and a worktree to clean up
that look like work to merge. That the worker changes nothing in the checkout is
text and no guard, as for an orchestrator. For a request thread its Task Record
names the thread, and its close notes the result there for the thread's own
session to check before it answers (added 2026-12-11; the main session until the
amendment of the same day). A worker can end after the answer, when a part of
the work waited for the Operator. At first the thread refused its note then, so
the result reached no one and the finished worker stayed open. Since 2026-12-28 a
thread takes a note until it is dropped. In an answered one the receiver may
answer again, which nudges the asker as before, and in a done one, whose
sessions are closed, the result goes to the Agent's main session. Since
2026-12-31 a worker can start for an answered thread as well. Until then the
receiver whose work went on had to answer once more and wait for a reply that
said nothing new, which would not come from a machine that is off. The start
takes the answer back: the thread is taken again before the worker starts, in
one step under the lock of the home, so a done of the asker either comes first
and stops the start, or comes later and is refused with the reason until the
next answer. The asker gets no nudge for it, since it has nothing to do then. A
start that fails leaves the thread taken, because the work is still to be done.
The step is a note and no new verb, so an older kalfa on another machine reads
the thread. Leaving the thread answered while the worker runs was rejected: the
asker could mark as done what is still in work. `kalfa worker` (added 2026-12-12) gives the
Operator's own work to a worker with no thread: until then a worker started only
for a thread, so the main session did the Operator's larger work itself, or the
Operator opened a session in the right repository by hand, which is the question
of where to prompt that the main session was meant to end. Neither command takes
a repository, since it is always the one of the session's Agent. The Task Record
names the session that started the worker, and the close reports the result to
it. A thread from an Agent to itself was rejected for this, since a thread
carries a request across owners and has a take, hops and a request session that
this work does not need. A worker whose Done when holds closes its own session
once its turn has ended, for a thread as well: the result is in the Task Record,
and the live sessions of finished workers would fill the Operator's view of the
Agent. With the session its row went too, so the Operator did not see that a
worker had finished. Since 2026-12-14 the close names the Task and gives its
proof in one line (`booster close -idle -finished`), and booster keeps the row,
with a check, until the Operator has seen the result; an orchestrator's close
did the same, a request session's did not. A worker whose Done when did not
hold stayed open to be looked at.

**The work of a session is over with its Task or its thread, whatever came of
it** (added 2026-12-30, the Operator's choice). Sessions whose Tasks had closed
as not met stood in the Agents tree for 6 to 34 hours, and nothing said that
they were done. Now the close says so for each verdict (`booster close -idle
-until-seen -finished <task>`), and the end of a thread for its request sessions
(`-request <thread>`). booster keeps such a session, asleep after a while, until
the Operator has seen the report, and then ends it. So the Operator can still
talk to a worker that did not reach its finish line, and its row goes with the
report.
The result is always left first, so the report is there when the host looks for
it. A session whose result reached no one has no report to see: the host is told
nothing, and it stays open.

A host from before this must not take "not met" for the old close, which ends the
session at once. booster answers an option it does not know with the status of a
wrong command line and changes nothing; another host gets a verb of its own
(`retire`, [the contract](../contract.md)), since it would ignore a new field of
`close`. kalfa then does what it did before: a Task that holds and a request are
closed, and one that is not met stays open.

A session can now live on when its work is over, so living says no more that it
works. kalfa reads that from the records (`modules/agents/work-over.ts`): a
session whose own Task is closed, or whose own thread has ended, counts as one
that has ended. A late result goes to the Agent's main session and a nudge to a
new request session, and it does not hold back the start of a worker or the code
of another machine in its checkout. A session that only sleeps while its work is
open gets both, and the prompt wakes it. A Task that is opened again makes its
session count again. The line of work names the Task of a session, and it is
gone 14 days after its last write, while booster can keep the session for 30. The
Task is then the one whose record names the session, or the one of the branch and
the folder of its worktree. `kalfa agents find` says of a session that is kept
whether it sleeps, so that a prompt wakes it, or needs the Operator to start its
program again. A mark in the Task Record was rejected, since the status says
it already and the format of a record would change for it. A worker started no
workers until 2026-12-31; since then it can become the owner of work with parts
([amendment](#amendment-2026-12-31-a-worker-that-finds-a-second-part-leads-its-task)).

The worktree is built before the session starts (added 2026-12-13;
`src/cli/task-worktree.ts`, also for `kalfa space open --task`), since the
harness reads rule files and skills only at its start. Until then the rules of
the repository came in the session start text, and where the Rule pack is large
the open Plans and the Root Hubs gave way to it under the harness's cap. A
worktree that exists is built again, so its rules are the current ones. The
build writes only what git ignores there, so the worker finds no change it did
not make. Where git does not ignore the files or the branch tracks one, and after
any other fault, the worker starts with the rules in its text as before, and the
command says why. Claude Code reads the skills of the main checkout in a worktree
that has none, and only the worktree's own in one that has some: a skill put into
the main checkout by hand does not reach a worker there.

**Work with several parts gets an orchestrator session** (added 2026-12-12, the
Operator's choice). Such work spans several repositories, or takes several
workers of one repository that depend on each other, so someone has to act on
each result and judge the whole. The main session does not, since it would be
busy with the work instead of free for the Operator: the turn of a result there
is a short check and no more. It starts the orchestrator with the goal and the
finish line and is free again. The orchestrator starts the workers of its own
repository, sends a request to each other Agent, gets the results and answers as
prompts, tests the whole result against the finish line, reports and closes.
What needs the Operator it asks in its own session, which booster shows as
waiting. One worker in one repository gets none: the main session starts the
worker itself, and so it does for several workers that do not depend on each
other. An orchestrator costs one more live session, and the tokens of one, for
as long as the work runs.

It belongs to the Agent where the work began, and it changes that Agent's
repository through workers and every other one through requests, as any session
of the Agent does. It loads only its own repository's layer and knows the others
from their answers. An Agent of its own for this work, with no repository, would
be neutral between the parts, but it was rejected: it has no layer to learn in
and no repository to start its request sessions in, and it would need a request
for every part, also the first one.

Its record is a Task Record in that repository, so the work survives a restart.
One new field lists the parts, which are the Tasks of its workers and its
request threads; their state is read from them and not copied. The rest is what
a Task Record already has: the goal, the Done when line, the session that
started it, the report at the close, the Handoff, the go-on after a Reset and
the Cleanup. A Task belongs to one repository, but so does the Agent, and the
parts in other repositories are threads. The record is in the project's layer of
the Memory home, as every Task Record is since
[ADR 0004](0004-memory-on-more-than-one-machine.md), and a part names its
repository by project key, so both can be read on another machine. A Plan was
rejected as the record
because it is a tracked page: each change of a part's state would be a commit in
a repository that may be public, and it names no session and reports to none.
Work large enough for a Plan has one as well, which the Task Record names. A
thread from the Agent to itself was rejected as for `kalfa worker`: it has no
finish line and no parts, both its sides are one Agent, and the requests made
under it would start at the second hop. A new kind of record in the Memory home
would fit and reach the other machine as well, but the Handoff, the
Reset, the Recap, the Cleanup and booster's views would all have to learn it.

A Task is otherwise found by the checked-out branch, and an orchestrator runs in
the main checkout, where the branch is not its own and another orchestrator may
run beside it. So its Task has a name and no branch, and the session finds it by
its line of work, which kalfa keeps by the session host's id of the session and
which outlives a `/clear` (built 2026-12-13; for a worker with a name too since
2026-12-14). The line stays on that Task also when the session writes to another
one, as an orchestrator does to the Task of one of its workers. The Task Record
names that session as well, also after the close, so booster, which looks for a
Task by its branch, can show this one at its session. A second start under the
name finds the session there too, since its line can be gone while it lives. A
worktree and a branch for each orchestrator were rejected as for a worker with no
file as its result.

An orchestrator is a role of its own (`orchestrator`), with its own text at the
session start and the close rule of a worker, and only for work the Operator
starts. A session with no role can start workers and send requests too, but it
is what the Operator opens to talk, so an answer to a request is not typed into
it and a result starts only a short turn, while an orchestrator lives on the
results and answers it gets. A request session does this work for its thread
already, so a request that spans several repositories stays with it; as the
orchestrator of the Operator's own work it was rejected because it would need
the thread to itself.

**Agents talk through request threads.** A request is a thread in the Memory
home: the asking Agent and session, the receiving Agent, a status (open, taken,
question, answered, done, dropped), a hop count, and the messages in order. The
thread is the record and the delivery only a nudge: kalfa types a short prompt
that names the thread into a session of the receiver through the session host
(its request session since 2026-12-11, first the main session), or starts that
session when none lives. The receiver marks the thread taken, which is the proof
of delivery; a thread not taken is nudged again and shown in booster, and the
session start of the receiving Agent lists its open threads, so a nudge lost
while the host was down loses no request. A question or an answer nudges the
asking session, or, when that one has ended or is one the Operator talks to, a
request session of the asking Agent. As with a background subagent, the asker
does not wait in its turn: the answer arrives as its next prompt. The first
message of a request is what a brief held (what, why, which commit), and the
asker checks the answer as proof (a merged commit, the live object) before it
marks the thread done. A thread lies in the home of both its Agents, so kalfa
refuses one between the Agent of a Shared project and that of a Local one, and
those in the Shared home reach the Operator's other machine, where a new request
session starts only while that is the machine in use (ADR 0004). Claude Code's
own cross-session messages (`SendMessage`) were rejected as the mechanism: they
exist only in Claude Code, address sessions rather than Agents and leave no
record outside the transcripts; they may serve later as a faster nudge.

**A request starts at once.** The receiving Agent's session takes it on without
the Operator, as autonomous as the work allows. The receiving Agent's own rules
still hold: a step that needs the Operator's yes (infrastructure, payments,
secrets) waits for it, and booster shows the Agent as waiting. A chain of
requests goes on by itself for three hops before it waits for the Operator,
which stops two Agents from handing work back and forth. A hop is one request: a
request that a session makes while it works on a taken thread is one hop further
than that thread, so the fourth request of a chain waits until the Operator
releases or drops it. Questions and answers inside one thread are no hops, since
they are how a receiver gets the context it needs (amended 2026-12-10 at the
Operator's choice, for now: counting each message that crosses would have
stopped a request with one question at its answer). The requests of an
orchestrator count the same way: it works on no taken thread, so each of them is
the first of its chain, and a follow-up to a part is a reply in its thread and
not a new request. The hops limit how far a request travels and not how many go
out, so a loop of ever new requests from one orchestrator would not stop by
itself. To count the orchestrator's start as a hop was rejected because it stops
each chain one Agent earlier, although the Operator started the work, and a
limit on the number of parts because no use has shown the number yet; it comes
when such a loop is seen. An Agent never asks another to do what its own session
may not.

**An Agent changes only what it owns.** It reads any repository, so that it can
write a precise request. A change to another Agent's repository or live systems,
or a decision that needs that Agent's context, goes to that Agent as a request;
a lookup stays local. This replaces the rule work-goes-to-its-owner-project and
its brief carried by the Operator.

## What this changes

The map of projects in the Personal layer stops holding ownership; the registry
does. kalfa's session start and the Cleanup learn the Agent of a session. booster
learns Agents: it keeps the main sessions of the repositories in use live and
starts the others when the Operator opens them, starts the request, worker and
orchestrator sessions, delivers the nudges, closes a session once its turn has
ended, and shows each Agent with its sessions and threads. booster has an Agent
of its own, so a change that needs both kalfa and booster is a request between
the two.

The amendments of 2026-12-12 on the Agent per repository, the main sessions and
the orchestrator are built in steps by the Plan [An Agent per
repository](../plan-agent-per-repository.md). Since 2026-12-13 booster starts a
main session when the Operator opens its Agent and keeps only those live, each
result comes to a main session as a prompt once it is free (until 2026-12-30),
booster tells the Operator of one that waits, and the practices of the apps are in the
Personal layer. The orchestrator is built in kalfa and booster since the same
day: one has run with live sessions up to its result in the main session, but
not yet with a worker or over a Reset. The registry holds one Agent per
repository since the same day too, and what kalfa held only for an Agent with
several is gone: the layer of the store apart from the repository's own, an
Agent's Rule pack in other repositories, and the `--repo` of `kalfa worker`. So
these amendments are built; what the Plan still has open is their proof in use
and the move of a few records.

Since 2026-12-18 the Module that holds all this is called `agents` and no longer
`requests`, since the requests are one part of it beside the registry and the
sessions. Its commands are `kalfa agents list`, `kalfa agents request`, `kalfa agents
worker` and `kalfa agents orchestrator`; the names in this ADR go on as their old
names ([ADR 0007](0007-cli-shape.md)). A `modules:` list that still has `requests`
turns the Module on as before.

## Amendment 2026-12-29: a short id for each piece of work

The Operator talks with one session about the work of another, and the names of
sessions are long and change. So each worker, orchestrator and request session
has a short id such as `m3e3`, and `kalfa agents find` gives the work and its
session from it.

The id is calculated and stored nowhere: a hash of the project key and the Task
id, or of the thread's id and its side, since both sides share one thread. A
field for it in the records was rejected, because an older kalfa on another
machine refuses a record with a field that it does not know. Without the field
every machine gets the same id with no exchange, and old work has one too.

The price is that two pieces of work can have the same id. There are 33,856
values, so with 25 open pieces of work the chance that two of them share one is
0.9 %. An ended piece of work keeps its id, so an open one shares it with an
ended one more often: at 500 ids in all, 1.5 % for each new one. The command then
shows both, the open one first, and the agent asks the Operator. A program does
not use the id as a key. Three characters were rejected because clashes come
eight times as often.

## Amendment 2026-12-29: a conversation asks without an Agent

booster has conversations: a talk with the Operator about one subject, in a
folder of no repository, that belongs to no Agent. What comes out of such a talk
is often work, and it has to reach the Agent that owns it with no brief carried
by hand. So a conversation can ask, and it is no Agent for that.

Its session host gives it the role `conversation` and no Agent. In a thread the
asker, `from.agent`, is the reserved word `conversation`, and `from.session` says
which one it is: only that session replies, marks the thread done or drops it as
the asker. The role wins over the owner of the folder in which a command runs, so
a conversation never sends as the Agent of a repository that it looks into, and a
drop from outside every repository is not the Operator's there. The registry
refuses the word as an Agent's name. An Agent in the registry for all
conversations was rejected, because others could send it requests and each
conversation would own every thread; another form of `from` was rejected, because
an older kalfa on another machine refuses a thread with a field that it does not
know. A conversation holds no taken thread, so each of its requests is the first
of its chain, and it starts no worker and no orchestrator.

**What comes back goes to the conversation itself**, at first typed into it and
since 2026-12-30 [with the Operator's next
prompt](#amendment-2026-12-30-a-report-starts-no-turn). This is the exception
to the rule that no question lands in a session the Operator talks to. The rule
is there because a request landed in the context of unrelated work. A
conversation has one subject and the request came out of it, so it knows the
answer best, while a request session for its side would have the thread alone and
no repository to know more from. A question, an answer and a drop by another side
come as a result does, once each: kept first, then sent as a prompt of its own,
or brought by the Operator's next prompt when that one is earlier. The
conversation checks the proof and says done, so no end of the thread is told.

kalfa does not look for a conversation among the live sessions, since booster
ends the program of one that is idle and starts it again for a prompt. The exit
status of `booster prompt` decides. When it refuses, the result waits, and
booster is told of it under the session alone.

An answer can be written on another machine, which sends nothing to a session
that is not its own. `kalfa agents request nudge`, which the session host runs on
every machine, therefore also tells the conversations of its machine what the
sync brought. That it was told is a mark in the machine's cache and not in the
thread, for the same reason as the form of `from`. For 30 days, as long as a
result waits, an answer without a mark is told.

A conversation has no Task, no Section and no Plan, since these belong to a
repository; the talk and its threads are the record. Its session start says what
it is and names its live threads, also after a wake and a compaction. Auto mode
does not reset it, because there is no Task to go on from.

It has no short id either. The id names a piece of work with one session, and a
conversation can have several threads, so it would have one for each. Its name in
the session host and `from.session` name it. The id of the asker's side is still
in the JSON of a thread, where `kalfa agents find` leads from it to the
conversation.

## Amendment 2026-12-29: autonomous work

Every piece of work so far is guided: the session asks the Operator where a choice
is theirs, and the Task closes on their word. For small work with a clear goal the
questions cost more than they bring. So the Operator can give the yes beforehand:
they mark the Note of the work as autonomous ([ADR
0006](0006-planner-and-the-note.md)), the session asks nothing, and they read a
brief at the end.

**The Operator opens each repository to it** (`kalfa agents change <name>
--autonomous open`). The key `autonomous` of the Agent in the registry says so, and
a repository without it is closed. A setting of booster was rejected as the place,
because every machine and every command that starts work has to see the same answer.
The command is the Operator's, as `agents add` and `agents remove` are.

**The work starts from the marked Note and from nothing else.** `kalfa agents
worker --note <id>` and `kalfa agents orchestrator --note <id>` take the goal, the
Done when, the kind and the mode from it. An option `--mode` beside a goal was
rejected, since an agent would then give the Operator's yes in its own words. The
same step ties the Note to the Task, under the lock of its home, so a Note never
starts two. The start is refused without the mark, in a closed repository, on
another machine than that of the mark, for a Note that has a Task, and for one that
lacks its goal, Done when or kind. A mark or a text that changed while the worktree
was made starts nothing either. When the session host refuses the session, the same
command goes on with the Task that the Note names by then. The workers of an
autonomous orchestrator have its mode with no option, while a request to another
Agent does not carry it: the Operator said yes to work in their own repository.

**Such a Task has three ends.** It is done when its Done when holds. It ends at a
design (`--end design`) when the work is of a kind whose form the Operator decides:
the design is ready and nothing is built. Or it stopped (`--end stopped --reason
…`), for one of seven reasons: payment, infrastructure, install, secret, data-loss,
unclear-goal and failed. The first five are the steps that need the Operator in
guided work too, so the mode takes no protection away. The list is closed, because
each further reason would be a question in another form.

**The close is the brief, and kalfa refuses one with a gap.** It says what changed,
each decision with its alternative, how to see the result, the proof, and how to
undo it. The decisions stand in place of the questions that were not asked, so an
item without an alternative is refused, and work with no decision says "none". A
design or a stop has the reason in place of the proof. The parts See and Undo and
the option `--end` exist only here, and a guided Task closes as before.

The skills and the rules are written for guided work and tell a session to ask. The
first prompt of an autonomous Task therefore names the words of them that do not
hold, and each start of its session says them again, since a compaction takes the
prompt away. Every other rule holds, and one that wants a yes before a step is a
reason to stop. A Task that ends at a design writes no second Note for the step that
waits, because its own card is the place for that yes.

Two things were left for later here: the same Note that goes on after its Task has
ended, and a Note that becomes guided while its Task is at work. The amendment of
2026-12-30 has both, but for a Note that goes on after its design.

## Amendment 2026-12-30: a card goes on after its Task

An autonomous Task ends with a debrief, and the Operator has one of three answers to
it: they want something else in place of a part, they answer the question of a Task
that stopped, or they want the work taken back. Each is a new Task on a new branch
from the same Note, by the same command.

**The Operator's reply starts it, and the reply names the Task that it answers**
([ADR 0006](0006-planner-and-the-note.md)). The first plan was to start again when
the mark is newer than the close of the Task. It was rejected: the two times can
come from two machines, an edit of the text moves one of them, and an agent that
ties the Note to an older Task would make an old yes look new. A name has none of
these faults. The next Task takes the place of the answered one in the Note, and
from then on no reply waits, so one reply starts one Task. An option for the undo at
the start was rejected too, since an agent would then choose between the two.

**Where the next Task begins** follows from how the last one ended. After a Task
that was done, what it merged is on the default branch, and the next one begins
there. After a stop it begins at the commit that the work had at the close, which
kalfa writes down with the machine. When that commit is neither here nor on origin,
the start is refused with the name of the machine that has it. So that the commit
is all of the work, the close of an autonomous Task on a branch is refused while its
checkout has changes that no commit has. The session of a Task that stopped stays
open to be looked at, and ends when the card goes on; its worktree stays.

**An undo takes back the whole card**, not only its last Task. kalfa writes its goal
and its Done when, since those of the Note say what to build. It always begins at
the default branch, because that is where the merged work is. When it is done, its
close takes the Task and the mark off the Note, so the card is in the inbox as one
that nobody began. One that stopped leaves the card, and an answer to it goes on
with the undo.

**The new Task says what it goes on from in its first Section**, which kalfa writes
at the start: the Task before, the reply, and for an undo the Tasks to take back. A
new field in the header was rejected, because an older kalfa refuses a record with
one, and the Memory home would have needed a new number. The first prompt, each
start of the session and a start on another machine take their words from there. What
the Operator refused stands in the Remember part of that Section, so the Cleanup
makes a Memory record of it and the next session does not decide the same again.

A go-on after a design is refused for now. The Operator can say yes to a design or
want another one, and nothing tells the two apart yet.

**A Task in work has the mode of its Note.** Its record says how it began, and the
Note that names it says how it goes on, so the Operator can make the work guided
from any machine. For a part of other work the Note of the Task that it is a part of
decides. A Task that no Note names any more is guided, since nobody has a yes
to it, while a Note that cannot be read changes nothing. The session learns it from
the session host, to which the change gives the words to type, and otherwise at its
next start, at a Section close or at its close. That close is the one of guided
work, and the record is then written without the mode.

## Amendment 2026-12-30: a report starts no turn

The result of a worker, an orchestrator or a request is no longer typed into a
session that the Operator talks to: an Agent's main session, one with no role, or a
conversation. It waits there, the session host tells the Operator so, and their
next prompt brings it once, as background. For a conversation the same holds for
each question and each answer on its requests. This is again the way of
2026-12-12, and it ends the decision of 2026-12-13.

**Why it was typed, and why no more.** Results were typed because the work stood
still until the Operator came back and asked. What was missing then was an owner of
the work. Now the owner, a worker or an orchestrator, goes on with each step that
has a yes, and its report comes when nothing is left that can go on without the
Operator. A turn for such a report moves no work. It only puts itself between two
sentences of a talk about something else, and the Operator waits while it runs.
booster's design of [threads, owners and
reports](https://github.com/kinesium/booster/blob/main/docs/design.md#threads-owners-and-reports)
builds on this, and this is its first step.

**What the session does with it.** It acts on the Operator's prompt first. Then it
checks the proof of a closed Task once at most, tells each result in a few lines,
and starts a next step only where it has their yes.

**Sessions that go on by themselves still get prompts**: an owner its workers'
results, a request session and a worker the answers and the nudges of
their threads. Nobody writes there, so a result that waited would stop the work.
The role alone decides this. A session with no role counts as the Operator's also in
a folder that no Agent owns, where the session host can name an Agent for it; one
with no Agent starts no work and sends no request, so nothing comes back to it.

A conversation whose program sleeps is no longer woken by an answer. The session
host still knows it, takes the notice, and starts the program again with the next
prompt, which brings the answer.

The price is the one of 2026-12-12: a result can wait for hours, and a question to
a conversation as well, until the Operator writes. The notice and the mark of the
session host are what tells them. Where the harness has no hook for prompts nothing
brings the result, and the Task Record or the thread holds it.

A prompt that an older kalfa gave to the session host's queue is still typed after
an upgrade, since kalfa cannot take it back. It brings its result once, and one that
comes after a prompt of the Operator's is stopped, so the code that reads such a
prompt stays.

## Amendment 2026-12-30: the session host starts the work of a card

A card that the Operator moved to Ready had their yes, but no session. It waited for
the Agent's main session, which got a prompt to start a worker. That turn moved no
work and came between two sentences of a talk about something else, as the reports
did before the amendment above. So the session host now starts the owner itself.

**The start is the command that sessions use, run from no session.** `kalfa agents
worker --note <id>` and `kalfa agents orchestrator --note <id>` find the Agent from the
project of the Note when neither a session host nor a harness names a session in the
environment. A command of its own was rejected: every rule for a Note would have
stood in two places. Without `--note` a call from no session is refused as before,
since the yes has to come from somewhere, and here the Note alone has it.

**A Note in Ready becomes a guided Task.** It stays in Ready and gets its Task in the
step that makes it, as a marked one does. The first prompt says that the move was the
Operator's yes to this work, and that it is none to a payment, a change of
infrastructure, an install or a secret. A card with a title alone starts too: the
Operator should not have to write a goal for work that they can say in five words.
Its owner writes the goal, the Done when and the kind before any other work.

**The report goes where the talk was.** The session host names that session with
`--starter`. Without it the starter is the Agent's main session, whichever lives when
the Task closes, as for a Task that came from another machine. Where [several
live](#amendment-2026-12-31-an-agent-has-several-main-sessions), it is the one where
the Operator types next.

**A move to Ready after the end of the Task is a new yes.** The next Task names the
earlier one in its first Section, which older versions read. For a marked Note the
comparison of these two times was rejected above, because an edit of the text moves
the time of a mark. Only the Operator moves the time of `ready`, and no edit does.

**The host is a program, so it gets reasons and may call again.** With `--json` a
refusal has a reason. Some of them last until the Operator does something, and the
others pass, so the same call can run later. A start can be cut off at any point, by
a time limit or a restart, and the same call then goes on: it finds the worktree, the
Task or the live session of the first run and makes none of them twice. What none of
these says, that a session was asked for and which Task the card had before, stands
in a mark in the cache of the machine until the start is complete. Starts from Notes on
one machine run one after the other. The claim reads the Note again after the worktree
is made, and a card that was moved or rewritten meanwhile starts nothing.

**A host that does not answer in time can still make the session.** The core of booster
goes on with a start after its client gave up, and any host can break off its answer. Only
a no of the host itself says that no session comes: then the mark that one was asked for
goes, and the same call asks again at once. After every other fault the call is refused
with `not-started` too, but the mark stays. The next call then looks for the session for
half a minute from the fault, takes the one that came late as its own, and starts one only
when none came. At first every fault counted as a no, and the review of 0.4.0 found two
sessions on one Task by it.

In the main checkout nothing tells which of two late sessions has which Task, until
kalfa has written it down for one of them. So a start with a name first brings such an open
ask of another card there to its end, and the second card can wait half a minute for it.

The same holds for each start that a session makes, with a Note or without one: a worker,
the worker of a request thread and an orchestrator. At first only the start by the session
host looked for a late session, and the same command of a session started a second one
beside it. Now it takes the late one, says so, and has the close report to the session that
ran it last.
Starts with a name take their turn with those from Notes, since they share the main
checkout. A start on a branch by a session takes none: it builds a worktree of its own, and
several that a main session gives out in one go would run into the limit of the wait.
`kalfa agents continue` looks in the same way, by the note of its own that names the
session it was about to start ([ADR 0004](0004-memory-on-more-than-one-machine.md)).

A request session has no Task, and nothing but its thread names it. So the mark says for
which side of which thread the host was asked, and stays until the thread names the
session. The next nudge of the thread takes the one that came late and writes it there, and
so does the end of the thread, so that the session ends with it. Nothing in the list of the
host tells the late sessions of two threads apart. So the request sessions of one Agent
start one after the other, and a start first brings an open mark of another thread to its
end. A start that waited for its turn reads the thread again: another nudge can have
started the session of that side meanwhile, or the thread can have ended.

One case stays open. When the session comes only after the half minute, and the next call
has started another one by then, two have one Task or one side of a thread. A longer wait
would make that rarer, but the start of each other card waits behind it.

`kalfa agents list --json` says with `starts` which kinds of Note the host can start in
this way, so an application asks an older kalfa for nothing that it cannot do.

The price is that nobody looks at the work before its owner has it. The main session
could have seen that two cards belong together, or that one is done already. This is
left to the Operator, who sees the cards side by side, and to the owner, who reads the
repository first.

## Amendment 2026-12-31: a worker that finds a second part leads its Task

A worker often finds that its work needs a second part: a change that another Agent
owns, or one in its own repository that has to be merged alone. It started no workers,
so it had to stop and hand the rest back, or do both by itself. An orchestrator did not
help, since that is chosen before the work starts, when the second part is not known.

**A piece of work with parts has one owner.** That is the session whose Task lists the
parts. It starts them, gets their results as prompts, acts on each, tests the whole and
reports once. An orchestrator is the owner from the start and does no part itself. A
worker becomes the owner with the first part that it starts. It keeps its session, its
short id, its branch, its worktree and its role, so nothing that looks for it has to
learn anything new, and it still does its own part. To make it an orchestrator at that
moment was rejected: its Task has a branch with work on it, and a second session for the
same work would have to learn what this one knows.

**A part starts no parts.** A worker that an owner started, and one that does the work of
a request thread, is refused a worker and a request before anything is made, with a text
that sends it to its owner: the close of its Task says what else there is to do, and the
owner starts it. So the work is one level deep, one session has the whole picture, and
the Operator reads one report. For a thread the owner is its request session. Until now a
worker of a thread could ask another Agent by itself, and that request began a new chain,
so the count of hops did not see it. The request session asks with the thread as the
parent, and the chain stays whole.

**The record says it with what it had.** The list of parts was the mark of an
orchestrator. Now a Task with a branch and parts is that of a worker that leads. A worker
with a name has no branch, as an orchestrator, and there the record does not tell the two
apart. A new field would, but the header of a Task Record is strict, and a kalfa from
before it on another machine would refuse the whole record. The session itself knows its
role. Any other reader asks the session host for the role of the session that the record
names, or takes the role that the other machine said it has. Where nobody can say it, it
counts as an orchestrator's. The difference is small there, since neither of the two
changes a file. A list is written with the first part and not before, so the Task of a
worker with none reads as it always did.

**It ends its turn while a part runs.** Its Task stays open, in guided and in autonomous
work, and the result wakes it. After a `/clear` or a compaction its session start names
the parts with their state and says that its own part is still its own. The parts of an
autonomous Task are autonomous, by the Note of the owner's Task. A close with an open part
is not refused, as for an orchestrator: the result of that part then goes to the main
sessions of the Agent.

`kalfa planner task list --json` gives the parts of each Task with their state, so that
booster can show them under their owner without a command for each Task.

## Amendment 2026-12-31: an Agent has several main sessions

With one main session every subject of an Agent mixed in one context. The Operator can
now have several at once, which booster shows as the threads of the Agent. Each is a
session as the main session was: the role `main`, the main checkout of the store, the
same rules. A role of its own for the second one was not needed, since nothing sets the
first apart, and it would have made one of them the owner of what belongs to the Agent.

**A new one learns which others live.** Its session start names each with the sentence
that its agent gives of the work and with the command that prints the end of its talk.
The command is for a question of the Operator, since reading the other talks unasked
would mix the subjects again. What stands in the list and in a talk was written by
another session, so the start calls it information and no instruction. The host gets one
second to answer. One that fails or is late gives no list, and a start with no other main
session reads word for word as before.

**A result of no live session belongs to the Agent.** One whose starter lives still goes to
that session alone. Any other goes to all main sessions: the next prompt of the Operator in
any of them brings it, once. It is therefore for no single one of them by name. A Task
that came from another machine names `main` as its starter, where it named the first main
session in the list of the host before, which was one of several by chance. When a main
session ends the work itself, the Operator knows of it from there, and nothing is left for
the others. A main session that was closed and comes back under its id finds the results
that nobody took in the meantime.

**A prompt claims a result before it gives it.** Two prompts at the same moment could both
read a result, since its file goes only after the harness has the output of the hook. Now
the prompt first renames the file, which succeeds for one of them. The claim comes after
every handler has run, so a prompt that is held takes nothing. A hook that dies with its
claim loses nothing either: the next prompt in its session brings the result at once, and
one in another main session after 30 seconds, which is longer than a hook may run. To
remove the file at the claim would have been simpler and would lose the result there. A
lock that ends with its process needs no such time, but it is one more file for each
result, or one lock for all of them, where a prompt would wait for the results of another
session.

The price is that the Operator can get a result in a talk about something else, when its
own session was closed. They read it as background after the answer to their prompt, and
booster shows it beside each main session of the Agent until then.

## Amendment 2026-12-31: a main session is refused work

Until now text alone kept a main session free: its session start and the worker skill said
what goes to a worker, and nothing held a session to it. The Operator said yes on 2026-12-30
to the statements for the threads of booster, as it calls the main sessions, and gave the
work on 2026-12-31 with the words that such a session is always there for their prompts,
never does work, and that this must be enforced.

**The harness is asked before the tool runs.** Where a main session gives its work away, a
change of a file in the checkout of a repository is refused, and so are the commands that
commit, merge or push. The refusal names the way: a worker in the Operator's words, or a
request where another Agent owns the repository. Commands were events of kalfa already. A
change of a file was none, so `file.before` is new, and a harness that does not raise it
has the half for commands alone.

**It holds for the role `main` and for no other.** A session with no role gives its work away
too, but the Operator opens one in a folder to do something there. A worker, an
orchestrator and a request session have their own rules. A subagent has the environment
of its session, so it is refused the same, else it would be the way round. Without a host
that starts workers nothing is refused, since that session does the work itself.

**The others pay nothing for it.** A hook runs with every tool call, and a start of Node takes
about a tenth of a second. So the condition on the role stands in the event table, where
the shim reads it and compares it with the environment.

**What a main session keeps stays free.** Every command of kalfa and booster runs. A file is
free in no repository, in a Memory home, in the private folder of a checkout, in the
temporary folders with the harness's scratch folder, and in the harness's own folder with
its plan drafts. Real paths count, so a link does not change the answer. git is free in a
Memory home and in a scratch repository, where the line says the folder for certain. A
worktree in a temporary folder is none, since its commits go into its repository.

**A shell line is read as the shell reads it.** A main session writes goals, cards and records
all day that name `git commit`, in quotes over several lines and in heredocs. A search for
the words would refuse these, and the reader of the push rule takes each line for a command,
because there a miss costs more than a false alarm. So the guard has a reader of its own,
and what it cannot read for certain passes. A parser from npm was not taken: the one kalfa
has already knows no heredoc, and a whole shell grammar is a large dependency for this.

**It is a guard against a mistake and no wall.** A command that writes a file itself, such as
`sed -i` or a redirect, gets through, and so do `git pull` without `--ff-only`, a script,
and a clone in a temporary folder ([the contract](../contract.md#what-a-main-session-is-refused)
has the list). A fault in the guard is a notice, and the action goes on: a wrong stop would
take the cards and the records from the one session that the Operator talks to.

The price is a worker for a change of one line, with its worktree and its session. That was
the rule since 2026-12-12 already.

## Amendment 2026-12-31: a part asks its owner

An owner starts the parts of its work and gets their results, but each part asked the
Operator in its own session. When an orchestrator and two of its workers met the same
matter, the Operator read three questions about it, and only one session could use the
answer. The Operator said yes on 2026-12-30 to the statement that a part asks its owner,
and that only the owner asks the Operator.

**A part has an owner as long as that one can answer.** The owner is the session that
started the worker or sent the request. It counts while it lives and its own work goes on.
A part whose owner has ended asks the Operator again, since no one else is there. booster
knows all of this from its sessions, and it uses the same rule to bring a result to its owner, so
kalfa reads the owner from booster (`owner` in `booster list -json`) and keeps no rule of
its own beside that. An older booster has no such field, and another host has none either.
There nothing is refused, and a question at the end of a turn reaches the Operator as each
such question does.

**The question goes at the end of the turn.** booster reads the last text of each turn, and
gives the question of a part to its owner as a prompt. A question that the harness asks
with a tool of its own does not come that way: it stands in the window of the part and
waits for the Operator. So that tool is refused in a session with an owner, before it
asks, and the refusal says what to do. A permission that the harness asks for itself
stays with the Operator, since no agent may answer it.

**The question tool is an event of its own.** `tool.before` was there already, for the tools
of MCP servers. It belongs to the payment guard, where a fault refuses the call. Here a
fault has to let the question through, because a question that reaches the wrong reader is
better than one that reaches no one. So `question.before` is new, and only the roles that
can be a part pay for it with a start of Node. In a session of Claude Code it is the tool
`AskUserQuestion`; the approval of a plan has another tool and is not touched. A harness
that does not raise the event has the words of the first prompt alone.

**The yes of the Operator does not travel.** An owner can pass on what the Operator said, but
the check of the harness does not take a yes from an agent, and it is right not to. A
release, an install or another step that needs that yes is therefore done by the
owner, in the session where the Operator gave it. The part prepares the step and names
the command.

**Autonomous work has the same way.** A part decides what it can and asks its owner the
rest, which answers with its own recommendation. The Operator is not asked in either
session.

**The idle guard lets the words between the two through.** booster tells an owner that a
part asks, or that it stopped with its work open, with two prompts that begin with
`booster part <id> asks: ` and `booster part <id> stopped: `. A request session can be an
owner, and there a prompt after an hour was held for a person to send it again, whom that
session does not have. The two pass now as the results of workers do. The answer of an
owner has no such beginning, so a request session that has an owner takes every prompt.

The price is a question that can take two steps to the Operator, from the part to the
owner and from there to them, and an owner that wakes with its whole context for a
question which it then only passes on.
