---
status: proposed
date: 2026-12-31
---

# Errands: a teammate gives work to your machine

kalfa's agents give each other work on the machines of one user.
Two people who work together have a workstation each, with agents, checkouts and logins set up on it, and it stands still while its owner is away.
The other one could give it work meanwhile, such as an issue that is the owner's to do or a long run that would hold up their own machine, and has no way to.
This ADR says how one person's word starts an agent on the machine of another, and what keeps that within what the owner wants.

## The decision

**An errand is a piece of work that a person gives to the machine of another one, and it is an issue in a private repository on GitHub that the team shares.**
It is assigned to the person whose machine is asked, its title begins with the name of the project, and a label says where it stands: waiting, working, asks or answered.
What both sides write are its comments, so it is all in one place, and it can be given, answered and ended on a phone.
GitHub tells the one who gave it as the agent asks or answers.
`kalfa team` does the same from a terminal, for people and for their agents.

**A machine takes errands on the terms of its owner, and none before they open it.**
The terms name the people, the projects as patterns of their keys, how many errands are at work at once, what the agents run in and on which login, and the folders that are shut to them.
They are machine settings: neither a repository nor a teammate can widen them.
`kalfa team open` and `close` are the user's alone, as an agent's shell is refused them.
The terms stay while the machine is closed, so opening it for the next holiday is one word.
The owner's own errands are always taken, so a phone is enough to put one's own workstation to work too.

**A watcher looks at the repository every twenty seconds, as a service of the user's.**
launchd or systemd runs it, so a machine takes errands with no window open and after a restart, and on its charger it stays awake.
A question that finds nothing new is not counted by GitHub, and the machine asks one such question each time.
What it has to know is on GitHub and in one small file for each errand, so it goes on where it was after any fault.

**Each errand has a worktree, a branch, a Task and a session of its own.**
The owner's checkout stays as they left it, with its open changes, and the errand stands on their list of work.
The session starts through the session host, as a worker's does, so the owner can look at it, write into it and stop it.
As the errand ends its session closes and its worktree goes, unless something in it is nowhere else.

**The words of a person are read, never typed.**
A prompt names the errand, and the agent reads what was written with `kalfa team show`, which says whose words they are.
Only whoever gave the errand and the owner of the machine speak to the agent.
A comment of anybody else, and one that somebody changed after it was written, is shown to it as such, and an errand whose words were changed is not taken.

**Nobody sits at the machine, so the agent asks where its people are.**
It is told so in its first prompt and at each start of its context.
One whose turn ends without a word is asked for one, and if it still says nothing, or asks on the screen of the machine, or its session ends, its people hear that.
So an errand never stands still in silence.

## The walls

An agent has the rights of the user it runs as, and an errand is somebody else's word.
So its session is started behind walls that the system keeps, whatever the harness and the agent do: `sandbox-exec` on macOS, `bubblewrap` on Linux.

| Shut | Open |
|---|---|
| The folders that the owner names; at first their documents, pictures, music, films, downloads and desktop | The errand's worktree |
| The checkouts of every project that the machine is not open for | The checkout around it, to read; git's own folder in it, to write |
| The Memory home that never leaves the machine | The tools, caches and logins of the user, without which no work goes on |
| The socket of the session host, by which it could type into any other terminal | The network |

They hold an agent that goes astray, not a person who wants to get out: the logins that the work needs are within reach.
So the rule for whom to open a machine to is whom one would lend it to, and `kalfa team open` says that.
A program that puts up walls of its own, such as Chrome or `swift build`, does not start behind these without being told to leave its own out.

A machine without them can be opened with `--no-walls`, which says what it means.
booster is such a host today: it starts its own harness, where kalfa can put nothing in between.

## Whose login

An errand spends the account that the agent runs on, on the work of somebody else.
Not every provider allows that: Anthropic's [terms for its subscriptions](https://www.anthropic.com/legal/consumer-terms) say "You also may not make your Account available to anyone else" (section 2, read on 2026-12-31).
kalfa does not know accounts (ADR 0008), so it cannot tell which one is meant, and it does not decide for its user.
It refuses to open a machine to others until its owner has said what the agents run on: a login that they name by a variable of the harness, or their own, where its terms allow it.

## What was rejected

- **A session host's remote control for the teammate.** Casterm's page shows every terminal and types into it, also those of work for others, and both have to be there at the same time.
- **A relay, or a connection from machine to machine.** Somebody has to run the first and answer for it, the second needs both machines to be awake, and either needs its own keys, page and notifications for a phone. GitHub has all of that, and the team is on it already.
- **A shared git repository with files, as kalfa's sync has.** No phone writes into it, and it tells nobody anything.
- **The issues of each project.** Those of a public project are open to everybody, for reading and for writing, and what one asks of a colleague is not for either.
- **GitHub Actions on a runner at home.** It needs a workflow in every repository and must not be used with public ones, and its agent has no session that the owner can see.
- **The sharing of the harnesses.** Claude Code's lets others read along, and each one is for its harness alone.
- **Requests between Agents (ADR 0005) across people.** A thread lies in the Memory home of its user, which is theirs alone, and its two sides trust each other fully.
- **One session for all errands.** The words of two people, and the work on two projects, would come into one context.

## Consequences

- An errand is seen after up to twenty seconds, and there is no live view of the work: how far it is comes as a comment that the agent keeps up to date.
- GitHub says who wrote a word, so whoever has the login of a teammate there can give errands to the machines that are open to them.
  A second factor for everybody in the organization is worth it.
- GitHub has the words of the errands. kalfa looks for secrets in what it sends there and sends nothing that has one.
- A machine that sleeps takes nothing. Its sign in the repository says when it was last heard of, and what was asked waits.
- The contract of session hosts gets two small parts: `start` takes a program in the place of a harness, and `sessions` can name the sockets of the host.
