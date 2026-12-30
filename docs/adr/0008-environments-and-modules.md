---
status: accepted
date: 2026-12-29
---

# kalfa in any environment: one contract, Modules anyone can write, one Task

kalfa was written for one harness, Claude Code, and one session host, booster.
The way of work in it is needed elsewhere too.
Castro, a harness on pi, had built its own tasks, ideas, lessons and handoffs beside it, so the same person had two of each, and neither harness could go on with the work of the other.

On 2026-12-29 the owners of kalfa, booster, Castro and Casterm put the four under one organization and decided that kalfa holds the whole workflow of an agent, for every harness.
This ADR says what form that takes.
The [Plan](../plan-environments.md) has what was tried before it and what was measured.

## The boundary

**What should still hold after a change from one harness to another is kalfa's.**
**What needs the running model, the screen or an account is the harness's.**

| kalfa | The environment |
|---|---|
| What the work is: Tasks, Plans, Notes | Running the model, its tools and its sessions |
| How agents should work: rules | Everything drawn, and every question asked on screen |
| What was learned and decided: memory | When a context is renewed, and the turn that does it |
| What an agent may not do: guardrails | Transcripts and the search in them |
| Sessions that give work to each other | Accounts, limits and what the use costs |
| The same memory on several machines | File snapshots, review and undo |
| The words that tell an agent all of this | The words for its own tools |

An environment is a harness, which runs the agent, a session host, which owns the windows, or both.

## The contract

**An environment meets kalfa in four places, each optional and each plain JSON** ([contract.md](../contract.md) has the documents).

| Part | Goes | Carries |
|---|---|---|
| Events | harness to kalfa and back | the moments of a session; the answer is context, a refusal or a notice |
| Resources | kalfa to harness | skills, rules, commands that ask or are refused, and variables for the agent's commands |
| Host | kalfa to the owner of the windows | list, start, prompt, close, notify |
| Data | screens from and to kalfa | the documents of `--json`, and the folders to watch |

**The harness says what it `can` and what it `does`.**
`can` is the Capabilities that an Adapter declares, said by the harness itself, with the same fallbacks.
`does` is new: a duty that the environment has itself, so that the Module for it stays out.
Castro renews its context and counts its use, so the Module `meter` never runs there, and no switch has to say so.

**A harness whose hooks cannot change gets an Adapter in kalfa; one that can run code speaks the contract itself.**
Claude Code has an Adapter.
Castro and the extension for plain pi speak the contract, so kalfa does not follow pi's interface, which changes between its minor versions.

**A session host is a program that answers six verbs**, and names itself to its sessions in `KALFA_HOST` and `KALFA_SESSION`.
The sixth, `retire`, came on 2026-12-30 ([ADR 0005](0005-agents.md)); a host from before it answers the verb with an error, and kalfa does what it did.
booster and Herdr, which came before this, keep the names they have, and kalfa translates.
So a new host needs no change in kalfa.

**An environment is supported once `kalfa setup check` passes for it.**
The check raises each event with a sample and holds the answer against the contract, so whoever writes an environment has one command that says what is missing.

## The Modules

ADR 0001 made Modules, and ADR 0006 made some of them always on.
Three things stood in the way since.
A Module was declared in five places.
One from outside kalfa could hold skills and rules but no code.
And nothing said that a Module needs another one, although `agents` read files of `sync` in 24 places.

**One folder is the whole Module, inside kalfa and outside.**
`module.yaml` says what it is, and can be read without running anything: its title, the Modules it needs, its events, its settings and its approvals.
`module.ts` says what it does: its handlers, its part of the session report, its commands and its step on the machine.
Skills, rules and tests lie beside them.
The code of a Module is loaded only when an event it handles, or one of its commands, comes.

**No Module is always on.**
This takes back the core Module of ADR 0006.
`planner` and `rules` are ordinary Modules that kalfa recommends, so "all, some or none" is a question a person can answer.
What stays without a Module is what runs them: events, settings, storage, the contract and `kalfa setup`.

**The machine settings list the Modules that are on, and nothing else decides it.**
Until now a Module could be on by its kind, by default, by a list, or off by a second list, and four rules said which one wins.
A person who never chose has the recommended ones.
Settings from before are read as they were meant, and written in the new form by the next command that changes them.

**A Module names the ones it needs (`requires`) and the ones it works with where they are on (`uses`).**
Turning one on turns on what it needs, and turning one off turns off what needs it.
Modules meet through a file `api.ts`, and only that of a Module they name; a test refuses any other import.

**Code comes only from a folder that a person added on the machine.**
A repository names Modules and brings none, so a cloned repository can run nothing.
`kalfa setup modules add` takes a folder or a git address, which it pins to a commit, and an agent's shell is refused it, as it is refused `enable`.

**A Module that does not load is left out with a notice.**
Where it guards an action, the action is refused instead.
A `module.yaml` that cannot be read counts as a guard of the commands, unless it still says for sure that it is none.

## One Task

A Task Record holds what was done, in Sections that are written once and never change.
Castro's tasks hold where the work stands now, in a text that changes all the time.
Work that goes over several sessions needs both, and they do not compete.

**A Task has a live part above its Sections**: the Steps, the decisions that hold for all of it, the open questions, the key files, and notes.
A command replaces one of these whole, and the live part has a limit, since it loads into every session of the Task.
A Section closes a piece of the work with its proof, as before.

**A Task has any number of branches, also none, and needs no repository.**
Of 126 tasks in Castro, 24 had several branches and 54 had none.
Without a branch the session holds its Task by its own id, as the Tasks of orchestrators already did.
A folder outside git is a project once a Task starts there.

**The finish line is asked of an agent and not of a person.**
An agent that starts a Task has to say when it is done.
A person who writes one down in a hurry does not, and the agent adds it when the work begins.

## One word for each thing

| Word | Is | Was |
|---|---|---|
| Task | one piece of work with a goal and an end | Castro's task and the Task Record |
| Step | one line of a Task's checklist | the plan of a task in Castro |
| Plan | a page over several Tasks | the same |
| Note | work that is no Task yet | Castro's idea, a deferred item, booster's card |
| Rule | how agents should work | Castro's preference, and a lesson that binds |
| Memory record | what was learned or decided | the other lessons of Castro |
| Handoff | what a session leaves for the next one | Castro's handoff, and kalfa's Checkpoint |
| Brief | the short view of a Task | kalfa's Handoff |
| Debrief | how an autonomous Task ended, as the user reads it | the brief of such a Task, which keeps that name in the JSON |
| the user | the person, in what agents read | the Operator |

**A handoff is written by the session that ends and kept with the Task, whoever renews the context.**
The harness decides when, and asks kalfa with `compact.before` what to keep.
It gives the text back with `compact.after`.
A summary that a harness made by itself is the same thing with a poorer author, so it needs no word of its own.
Castro uses the freed word, Checkpoint, for a snapshot of files.

**The files keep their names.**
A folder `checkpoints/` holds the handoffs, and a header still says `done-when`, since a machine with an older kalfa reads the same Memory home.

**Agents write rules and records at once, and a person looks afterwards.**
A review before did not work on either side: ADR 0003 ended it after 19 proposals waited, and 56 of 66 lessons waited in Castro.
Each write is a commit of the Memory home already, so `kalfa memory recent` shows what is new, and `kalfa memory undo` takes one back.
Nothing else of the home goes back that way, and never its format, which other files can need by then.

**A repository whose origin changes keeps its memory where it is until the user says where it goes.**
The key of a repository is its origin, so a new address, a fork and another repository in the same folder look alike.
kalfa asks at each session start and moves nothing by itself.
`kalfa memory move` takes the records, the Tasks and the Agent to the new key, and with `--leave` they stay.
An agent's shell is refused the command, and nothing moves while another checkout on the machine keeps the old origin.

## Considered options

- **kalfa as a library inside Castro.** Two versions would share one storage, whose format changed three times in December, and a write that waits on a lock would stop the screen.
- **A pi extension from kalfa that Castro loads.** The two would have to be released together, since Castro pins pi.
- **kalfa as an MCP server.** Its tools would sit in every session's prompt, and events, rules and guards would still need all of the above.
- **The core Modules kept, with a switch for each.** A Module that is always on, but for a switch, is a default with two names.
- **The Task of Castro kept beside the Task Record, joined by an id.** Each command and each screen would have to ask which of the two knows more.

## What this changes in the other ADRs

- [ADR 0001](0001-kalfa-shape.md): the project file still opts in, and the machine settings decide first. The boundary between Core and Adapter stays, and a harness can now be its own Adapter.
- [ADR 0003](0003-short-and-long-term-memory.md): the Core no longer owns the rules. They are the Module `rules`, which can be off as a whole.
- [ADR 0006](0006-planner-and-the-note.md): there is no core Module. The Note and its commands stay as they are.
- [ADR 0007](0007-cli-shape.md): `modules-off` and the default Modules of its amendment of 2026-12-22 end. The shape of the commands, their audiences and the documents of `--json` stay.
