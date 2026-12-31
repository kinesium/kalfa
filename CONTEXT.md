# kalfa

kalfa is a method and a toolset for working with coding agents across many
projects. It holds the workflow, the guardrails and the agent tooling once, and
each project turns on only the parts it uses. The name is the journeyman who
works under the master: the agent works, and the user decides.

## Language

### People

**User**:
The person who directs the agent, approves risky actions and owns every decision.
_Avoid_: Operator (the word until ADR 0008), owner, master

### Structure

**Environment**:
What an agent runs in: a harness, a session host, or a program that is both.
_Avoid_: platform, client

**Harness**:
The program that runs an agent: its model, its tools and its sessions, such as Claude Code, Castro, pi or Codex.
_Avoid_: agent (when the program is meant), client, tool

**Session host**:
The program that owns the windows that sessions run in, and that can list, start, prompt and close them, such as Casterm or booster.
_Avoid_: terminal, multiplexer

**Contract**:
The JSON documents by which an environment and kalfa talk: events, resources, the host's verbs and the data of screens (`docs/contract.md`).
_Avoid_: API, protocol (its number alone), integration

**Adapter**:
The thin part of kalfa that translates the hooks, files and features of one harness that cannot speak the contract itself.
_Avoid_: plugin, driver, integration

**Core**:
What runs the Modules: events, settings, storage, the contract and the CLI. It has no workflow of its own.
_Avoid_: base, kernel

**Module**:
One folder with one part of the workflow: what it is (`module.yaml`), what it does (`module.ts`), its skills and its rules. It is on for a machine when the machine settings list it, or for a repository when its project file names it, and none is always on.
_Avoid_: plugin, extension, pack, core Module, default Module

**Recommended Module**:
A Module that kalfa advises for every machine, and that is on where nobody chose yet.
_Avoid_: default Module, built-in

**Planner**:
The Module `planner`, which holds the work data of every repository: Tasks with their Sections, Plans, the Recap and the Notes.
_Avoid_: plans Module, tracker, ledger

**Project file**:
The committed `kalfa.yaml` at a repository's root that names the Modules the project turns on.
_Avoid_: config, manifest

**Overlay**:
Text that kalfa appends to a third-party skill, so the skill gets local rules without being edited in place.
_Avoid_: patch, fork

**Capability**:
What a harness can, as its Adapter or the harness itself says, and what a Module does where one that it needs is missing.
_Avoid_: feature flag, requirement

**Duty**:
What an environment does itself, so that the Module for it stays out: the renewal of a context, or the count of its use.
_Avoid_: feature, capability (what kalfa can use)

**Audience**:
Who a command of kalfa is for: a person, an agent or a program. It decides what the help shows and who is told that a name is old, never who may run the command.
_Avoid_: role (a session has one), permission, visibility

### Events

**Core event**:
A harness-neutral moment in a session that Modules handle: `session.start`, `prompt.submit`, `command.before`, `file.before`, `tool.before`, `question.before`, `tool.after`, `compact.before`, `compact.after`, `turn.end`, `section.close` or `task.close`. The end of a turn is for work that nobody waits for: its handlers run apart from the harness.
_Avoid_: hook (for the neutral event), trigger

**Dispatcher**:
The single entry point that receives a Core event, from a harness hook or through the contract, and runs the handlers of the Core and of the Modules that are on.
_Avoid_: router, hook runner

**Payment step**:
A tool call that can cause a payment: a shell command, a web request or a tool of a MCP server on a list of kalfa's own, to which the user and a repository add. Whether it costs something this time does not matter.
_Avoid_: purchase (what comes of it), paid command

**Payment guard**:
What refuses each Payment step in every session, until the session host says that the user typed a yes to the question for exactly this step. That yes is good for one run, and nothing else counts as one: no yes in general, none that somebody passed on, no card and no mark.
_Avoid_: approval, permission (the harness's own, which still holds after it), the guard of a main session (another one)

### Work

**Task**:
One unit of work with one goal, closed when its finish line holds. It has any number of branches, also none, and it can be of a folder outside git.
_Avoid_: ticket, job, chunk

**Live part**:
Where the work of a Task stands now, above its Sections: the Steps, the decisions that hold for all of it, the open questions, the key files and notes. A command replaces one of them whole, and it loads into every session of the Task.
_Avoid_: state, plan (a page over several Tasks), notes

**Step**:
One line of the checklist in a Task's live part.
_Avoid_: todo, Section (a piece that is done, with its proof)

**Kind of work**:
What a Note or a Task may say of its work, so that the design before the build has a form that fits: small, screen, structure, direction or research. Work of which nobody said it has none.
_Avoid_: type, category, size

**Mode**:
Whether the session of a Task asks the user (guided, which is every Task of which nobody said otherwise) or asks nothing and ends with a Debrief (autonomous). The user alone marks a Note as autonomous, in a repository that they opened to it, and the Task gets the mode from its Note. While it is in work the Note goes on to decide it, so the user can make the work guided at any time.
_Avoid_: auto mode (another thing: it starts a fresh context between two Sections), unattended

**End**:
How an autonomous Task closed: done, at a design that waits for the user's yes, or stopped for one of seven reasons that need them.
_Avoid_: outcome, result (that of any Task)

**Reply**:
The user's word on an autonomous Task that has ended, with which its Note goes on as a new Task: go on, with what they want or answer, or undo, which takes back what all Tasks of the Note merged. It names the Task that it answers, and starts one Task.
_Avoid_: answer (one case of it), mark (the yes to the first Task), feedback

**Debrief**:
The close of an autonomous Task, as the user reads it: what changed, the decisions with their alternatives, how to see it, the proof or what is needed, how to undo it, and what nobody checked. Its JSON key is `brief`.
_Avoid_: brief (what a session reads to go on with a Task), report

**Next card**:
A Note that the close of a Task names as a next step which waits for the user's yes. It has a goal, a Done when and a kind, so the user can start it as it is.
_Avoid_: follow-up, next step (also one that needs no yes)

**Section**:
One logical step inside a Task, recorded when it closes, with the machine it closed on, the commit that was checked out and how many commits were not pushed.
_Avoid_: chunk, phase, step

**Task Record**:
The private file that holds one Task's Sections: what was done, findings with proof, decisions, the findings to keep and next steps, with the time the Task started, each Section closed and the Task closed. It is in its project's layer of the Memory home; in a repository that had Task Records before that, it stays in the git-ignored `.kalfa/` until `kalfa planner task migrate` moves them all. That of an orchestrator session, or of a worker whose work has no file of the repository as its result, has a name of its own instead of a branch's and names its session. An orchestrator's also lists the parts of its work; the state of a part is read from the part's own record.
_Avoid_: brief, notes, journal

**Brief**:
The short view of a Task that a fresh session reads to go on with it.
_Avoid_: Handoff (the word until ADR 0008), summary, context dump

**Handoff**:
What a session leaves for the one that goes on with its work: the summary at a compaction, or the text that a harness writes before it renews the context. It is kept with the Task, in the folder `checkpoints/`.
_Avoid_: Checkpoint (the word until ADR 0008; Castro uses it for a snapshot of files), snapshot

**Recap**:
Where the work of a repository stood, joined from its Plan, its last Task Record, the last handoff and the commits since; a new session after some idle days starts with it.
_Avoid_: recap of a session (the harness's own `/recap`), status, summary

**Plan**:
A tracked list of the steps of a larger piece of work, with the state of each step; above them stands its design as statements, or its frontmatter says why it has none.
_Avoid_: roadmap, backlog, todo

**Deferred item**:
Work the user has named but not taken on, with the condition that brings it back. It lives in the private deferred list of its Memory layer, not in the repository, and it is not a Memory record: it leaves the list when the user takes it on (it becomes a Plan or a Task) or drops it. A condition is only reported; it never starts the work.
_Avoid_: deferred record, backlog item, parked task

**Cleanup**:
The agent's reconciling of a closed Task Record into Long-term memory and the Rule packs, from the findings in its Sections' Remember parts, with the upkeep of a layer over its budget; kalfa gives its steps at Task close, and after it `kalfa planner task reconciled` marks the record reconciled. The records closed before the Cleanup existed had their findings sent to the inbox, so `kalfa memory migrate` marks them reconciled without one, once per repository. A closed record that missed its Cleanup is named at session start and taken in by the next Task close's Cleanup.
_Avoid_: consolidation, reflection, memory review, Memory candidate

**Remember part**:
The `**Remember:**` part of a Section: one bullet per finding the Cleanup takes into Long-term memory. The old part names Memory candidates and Lesson candidates are read as it.
_Avoid_: Keep part, Memory candidates, Lesson candidates

### Sessions

**Workspace**:
The Herdr workspace of one repository, labelled with the repository's folder name; its tabs hold the agent sessions and tools of that repository and of its worktrees.
_Avoid_: space, project window, session group

**Preset**:
A named, ordered list of tabs (agent tabs and command tabs) that a Workspace opens with; it is the user's own, kept in the machine settings.
_Avoid_: layout, template, profile

**Main checkout**:
The repository's first working folder, the one its worktrees point back to; it holds the private state of every worktree's Tasks.
_Avoid_: main worktree, primary clone

**Board**:
The list of every agent session in every Workspace, with its Task, state, context, idle time, cache state and Next.
_Avoid_: dashboard, overview

**Auto mode**:
A mode of a session that a session host (booster or Herdr) runs, in which the session resets itself at logical points past 100k tokens (a Section close where the work moves on, a Task close), after its turn ends; it never asks the user to compact.
_Avoid_: autonomous compaction (for the mode), smart compaction, autopilot

**Reset**:
A `/clear` at a logical point of a Task, after which the session goes on from the Task Record with a small context. In Auto mode the session host types it, without the user, and then the continue word that names the Task, so the session goes on by itself and asks at once what its Next needs from the user. The host types the `/clear` only at a moment when the session can take it, never over the user's unsent text; once the conversation goes on first, with a new prompt or a compaction, the Reset is dropped.
_Avoid_: compaction (a `/compact` is not a Reset), restart, handoff

**Line of work**:
The Task, and its repository, that a session of a session host worked on last, kept per host session so it outlives `/clear`; that of a session whose Task has a name and no branch (an orchestrator, some workers) stays on that Task. A Task that a session starts or switches to by its name stays its own until another branch is checked out. A continue word loads its brief wherever the session's folder is, and in a session without one it lists the lines of all sessions for the user to choose from.
_Avoid_: pointer, last task, context

### Agents

**Agent**:
A named owner of work: one repository, which is its Store, the live systems it owns and changes, and the sessions it runs (ADR 0005). Every repository in the session host's Project list has an Agent of its own, with the name of its Project in lower case; the Infra Agent is the one with live systems, and keeps its name.
_Avoid_: bot, persona, role, subagent (a harness's in-session helper)

**Store**:
The one repository of an Agent: the Agent works in it, and it holds the Agent's context, which is its instruction file, its Rule pack, its Plans and ADRs, and the Project layer of its key.
_Avoid_: context repo, home (the Memory home is another thing)

**Agent's layer**:
The Project layer of an Agent's Store. A session in the Store has it as its Project layer, and only one in a folder that no Agent owns sees it as a layer of its own: that of the Agent its session host names, with its rules in the session report. `--layer agent` writes to it there.
_Avoid_: Agent layer as a third kind of Memory layer (it is a Project layer)

**Agent registry**:
The private file in the Memory home that names each Agent, its Store and its live systems; each repository is the Store of exactly one Agent. With two homes each has its own, for the Agents of its projects. The user adds and removes an Agent (`kalfa agents add`, `kalfa agents remove`) and opens its repository to autonomous work (`kalfa agents change`); a repository without an Agent is the normal case.
_Avoid_: ownership map, project list (booster's list of repositories)

**Main session**:
A session of an Agent that is the user's first interface to it. An Agent can have several at once, each a talk on a subject of its own, which booster shows as the threads of the Agent, and a thread is what the user calls it there; all have the same role and the same rules, and the start of one names the others that live. It starts in the Store, reports on the work that goes on, talks about what comes next, and stays free for the user. It does little work itself (what it knows, a little research on the matter at hand, memory and rules, the upkeep of Tasks and requests) and gives everything else to a worker session, whatever its kind, and work with several parts to an orchestrator session. Where the session host starts workers, a change of a file in a repository, a commit, a merge and a push are refused in it and in its subagents. Nothing is typed into it: the result of work it started (a worker's, an orchestrator's, the end of a request) waits for the user's next prompt, after which it reads the record of a closed Task, checks its proof once at most, tells the user and asks before a step they have not approved. Each request thread has its own request session. Its session host starts the first one when the user opens the Agent, and keeps each live until the user closes it. A session with no role that the user opened in an Agent's repository works the same way; where the session host starts no workers, the session does the work itself.
_Avoid_: entrypoint, coordinator, lead session, orchestrator (a session of its own)

**Owner**:
The session that leads a piece of work with parts: its Task lists them, the Tasks of the workers it started and the request threads it sent, each with its state from its own record. It starts the parts, gets their results as prompts, tests the whole against the finish line and reports once. An orchestrator session is one from its start and does no part itself; a worker session becomes one with the first part that it starts, keeps its branch and its role, and still does its own part. The request session of a thread is the owner of that thread's work. A part starts no parts: it tells its owner in the close of its Task what else there is to do. A part also asks its owner and not the user, as long as the owner lives and has work: the owner answers from its goal and its decisions, or asks the user in its own session and passes the answer on. A step that needs the user's own yes, such as a release or an install, is the owner's to do.
_Avoid_: parent, lead, coordinator, the owner of a repository (its Agent)

**Orchestrator session**:
A session (role `orchestrator`) that is the owner of one piece of work of the user's with several parts, in several repositories or in several workers of one repository that depend on each other. It belongs to the Agent where the work began, and its record is a Task Record there that lists the parts: the Tasks of its workers and its request threads. The main session, or one with no role, starts it with the goal and the finish line (`kalfa agents orchestrator`), in the main checkout; it finds its Task by its line of work, starts the workers of its own repository, sends a request to each other Agent, gets their results as prompts, tests the whole against the finish line, reports and closes. It asks the user in its own session. Work that one worker can do has none, a worker that finds a second part leads it itself, and a request that spans several repositories stays with its request session.
_Avoid_: coordinator, lead session, main session (the user's way in), request session (one side of one thread)

**Request session**:
A session kalfa starts through the session host for one side of one request thread, in the Agent's Store, when a nudge finds no live session on the thread for that side; the thread records it. As the receiver it takes the thread, does a small request itself and gives a larger one to a worker session; as the asker it answers a question or checks an answer. It closes once the thread is done or dropped and its turn has ended.
_Avoid_: thread session, receiver session (it may serve the asker)

**Worker session**:
A session an Agent's other session starts to do one Task. Where the result is a file of the Agent's repository it works in a worktree of its own, on the Task's branch; where it is none (research, a diagnosis, a live step) it has a name and no branch, and works in the main checkout, where it changes no file. It works for a request thread (its request session starts it, and the Task close notes the result in the thread and nudges the thread's own session, or brings it to the Agent's main session when the thread is done), or for the user's own work (the main session, or one with no role, starts it for all but a little work, several side by side for separate pieces; an owner starts it for a part of its work), and the starting session gets the result: an owner as a prompt, one the user talks to with the user's next prompt. Its Task Record names the thread or the starting session. A choice that is the user's, as in a design or a plan, it talks through with them in its own session. It closes once its Done when holds and its turn has ended; the session host shows it as finished, with its proof, until the user has seen the result. A worker that finds a second part of its work starts it and is the Owner from then on; one that is itself a part, or works for a thread, starts none.
_Avoid_: subagent, child session

**Conversation**:
A session (role `conversation`) in which the user talks about one subject, of no Agent and in no repository; the session host makes it and keeps its session id for its whole life, also while its program does not run. It has no Task, starts no workers and changes no repository that an Agent owns: it sends each owner a request after the user's word, gets each question and each answer as a waiting result, and says done itself. It counts as Local, or as Shared when its session host says so (`KALFA_PLACE`).
_Avoid_: chat, main session (an Agent's), an Agent named conversation (the word is the asker's name in its threads)

**Short id**:
The four characters, letter, digit, letter, digit (`m3e3`), by which the user refers to a worker, an orchestrator or a request session in chat; `kalfa agents find` gives the work and its session from it. It belongs to the work and not to the session: to the Task, or to one side of a request thread. So it stays the same on each machine and after a restart, a `/clear`, a move to another machine and the close. A main session and a conversation have none.
_Avoid_: session id (the session host's own), key (two pieces of work can have the same one)

**Request**:
A thread from one Agent, or a conversation, to another Agent, in the Memory home that holds both (none goes between a Shared and a Local project), with a status (open, taken, question, answered, done, dropped) and its messages in order, among them the receiver's notes of each step of its work; the thread is the record, and the session host's prompt that names it is only a nudge.
_Avoid_: brief (what a request's first message holds), message, ticket

**Nudge**:
The one-line prompt that names a request thread, typed through the session host into a session of the other side: a live session on the thread for that side (the asking session or the one that took it, then its request session), else a new request session started with the nudge; never a session the user talks to, also not when that one sent or took the request. It carries nothing the thread does not hold; the session start lists what a lost nudge missed.
_Avoid_: notification, message, delivery (the take is the proof of delivery)

**Waiting result**:
What the closed Task of a worker or an orchestrator, or the end of a request thread, leaves for the session that started the work, where the user talks to it, or for the Agent's main sessions when that one no longer lives; for a conversation also each question and each answer on its requests. It starts no turn: it waits, and the user's next prompt there brings it once, as background; where it is for several main sessions, the next prompt in any of them does, and two at the same moment do not both bring it. It is kept by the session host's id of the session, so a `/clear` loses none. The session host is told of it in one line, so the user learns that it waits from a notice and a mark on the Agent. Sessions that go on by themselves (an orchestrator, a request session, a worker) get what they wait for as a prompt instead.
_Avoid_: notification (the host's notice only tells of it), message, wake (a handler's own request for the next event)

**Hop**:
One request in a chain of requests: a request that a session makes while it works on a taken thread is one hop further than that thread. The fourth request of a chain waits for the user's release; questions and answers inside one thread are no hops, and each request of an orchestrator, or of a worker that leads, is the first of its chain.
_Avoid_: round, bounce, a message that crosses to the other Agent

### Memory

**Short-term memory**:
The detailed memory of a project's recent work: the Task Records and handoffs of its open Tasks, and of each closed Task whose Plan is still open, that an open Task names, or that closed only a few Active days ago. The agent cleans it up into Long-term memory; only then can a record leave it, and leaving moves the record and its handoffs to the archive of the project's layer, where search still finds it.
_Avoid_: working memory, session memory, journal

**Active day**:
A day with a commit or a session start in a repository, on any of the user's machines; the age of a closed Task counts in these, so idle days do not age it.
_Avoid_: working day, business day

**Long-term memory**:
The reconciled, lasting memory of the agent: Memory records in the Memory home, linked to each other, that the agent retrieves as the work needs them, not all at once.
_Avoid_: standing memory, recall memory, archive, knowledge base

**Hub**:
A Memory record that maps one subject: a short text and the links to the records of that subject.
_Avoid_: index, topic, map of content

**Root Hub**:
The top Hub of a Memory layer: a short map of the layer, with links to its subject Hubs, that loads at every session start. Its id is `root`; after a supersede, the record at the end of the chain takes its place.
_Avoid_: index, home page, MEMORY.md

**Memory layer**:
One of the two private scopes in the Memory home, each with its Long-term memory and its private Rule pack: the Personal layer and the Project layer.
_Avoid_: memory file, context

**Personal layer**:
The user's private layer that applies in every project: what the agent knows about the user and the work in general, and the rules that hold everywhere.
_Avoid_: global memory, user memory

**Project layer**:
The private layer of one repository: its decisions, environment facts and rules. It is kept outside the repository, in the Memory home, and every work tree and clone of the repository shares it. booster keeps the notes of the project in it (`kalfa notes`), which kalfa carries and does not read.
_Avoid_: local memory, repo notes

**Memory home**:
The one private place, with its own history, that holds the Personal layer and every Project layer. It is never inside a project repository. It carries one format number for all its files, so an older kalfa can tell that it must be upgraded. A machine with a sync list has two of them, a Shared home and a Local home (ADR 0004).
_Avoid_: memory store, memory dir

**Shared home**:
The Memory home that the user's machines have in common (ADR 0004): the Personal layer, the layers of the Shared projects with their Task Records, their Agents in the Agent registry, and the Requests between those Agents. Nothing from a Local project is written to it, but for a record that the user lets go there (`kalfa memory promote`). The sync Module carries it through one branch of a private remote: a session start takes in what the other machines sent, and the end of a turn sends what it wrote; `kalfa sync now` does both at once.
_Avoid_: remote memory, synced memory, cloud memory

**Local home**:
The Memory home whose content never leaves its machine (ADR 0004): every layer that is not in the Shared home, with a Personal layer, an Agent registry and the Requests between its Agents, and the notes of booster that belong to no repository. A session in a Shared project reads nothing of it.
_Avoid_: private home, offline memory

**Shared project**:
A project that the user's sync list matches (ADR 0004); its Project layer is in the Shared home, where `kalfa sync add` moves it.
_Avoid_: synced project, listed project, remote project

**Local project**:
A project that the sync list does not match (ADR 0004); its Project layer is in the Local home of each machine that works on it. Its sessions read both Personal layers and write to that of the Local home. A session outside any repository counts as one.
_Avoid_: private project, unlisted project, excluded project

**Machine in use**:
The machine where the user typed last (ADR 0004); a prompt the session host types for kalfa, a program or an agent does not count. Only there does a new Request get its request session. It is a mark and not a lock: work on every other machine goes on. Each machine tells the others when that was, with its last sync and its sessions in work; `kalfa sync machines` shows it.
_Avoid_: active machine, primary machine, owner, lock

**Code bundle**:
The unfinished code of one checkout of a Shared project (ADR 0004), its commits that are not pushed and its changed tracked files, that kalfa sends to the Shared home's remote so another machine can go on with the work. It names the untracked files and does not hold them, and a secret in it stops it. The end of a turn sends it, the session start of another machine names it, and `kalfa sync pickup` puts it on a worktree there, or on the checkout that the work once left.
_Avoid_: snapshot (a handoff is not code), WIP branch, stash

**Continue here**:
The one step that goes on with an open Task of another machine on this one (ADR 0004), `kalfa agents continue` and a click in booster: the Code bundle comes, the open and idle session that had the Task here before or a new one goes on with it, and the records name this machine. The machine that lost the Task shows its session as moved. It is the user's, and nothing does it by itself.
_Avoid_: handover, transfer, pickup (which brings the code alone)

**Memory record**:
One piece of Long-term memory in one file, of one type: a fact (how something is), a decision (what was chosen and why), an open item (left open on purpose) or a Hub. It links to related records, has a status and the date it was last confirmed; a newer record can supersede it, and a closed one stays searchable. Its layer is its scope. One that holds on one machine only names it (`machine:`, ADR 0004): no session on another machine recalls it, and search there shows it last.
_Avoid_: memory entry, note, memory file

### Instructions

**Rule pack**:
A set of rules in harness-neutral files, each loaded at every session start, only when the agent touches a matching file, or as a skill when the work fits it. A Module's Rule pack is generic and public; a Memory layer's Rule pack is private and lives in the Memory home, where `kalfa rules` writes it. A rule of a Memory layer can name the one machine it loads on.
_Avoid_: domain memory, guidelines, rule records

**Instruction file**:
A harness file that kalfa writes from a Rule pack, so the harness loads its rules natively: always, or for matching paths. For Claude Code it is a file under `.claude/rules/` of the repository or of the user's home.
_Avoid_: rules file, CLAUDE.md, memory file

**Lesson**:
A rule that came from a fault, with a link to the Memory record that holds the proof of that fault.
_Avoid_: learning, takeaway
