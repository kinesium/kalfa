---
status: accepted
date: 2026-12-31
---

# The payment guard: no step that can buy runs without the user's yes to that step

An agent with a key can rent a server with one command.
The rule that it asks first is a text that a model reads, and a yes in general, a yes that another agent passed on or a card marked autonomous can be taken for one.
The user wants no payment without a yes of their own to that very payment, so this ADR puts a program between the agent and the step.

## Refused until the host has the yes

**Each step that can cause a payment is refused in every session, and one thing lets it through: the session host says that the user typed a yes to the question for exactly this step.**
The role of the session does not matter, nor its mode, and a subagent is refused as its session is.
The host has that yes from a field of its own window, spends it with its answer, and compares the step as a whole.

kalfa does not look for the yes itself.
A transcript, a card, a mark and a file can all be written by an agent, and the guard would then trust the one it guards.
A permission question of the harness was rejected too: one Enter closes it, and it shows a command and no amount.

The guard gives no allow.
After a yes it says nothing, and the harness judges the step by its own rules as if there were no guard.

**With no host that can carry the yes, the user runs the step themself.**
That holds for a session in a bare terminal, for one in Herdr, and for a host that is too old, too slow or broken.
A yes in the talk was rejected as a way out there, since it cannot be told from the words of a program.

## A list, read as the shell reads it

**What counts as a payment is a list that kalfa ships, and entries only add to it.**
It names commands, addresses for a `POST`, and tools of MCP servers, each with what it buys.
The user adds to it in the machine settings and a repository in its `kalfa.yaml`, and neither can take an entry away.
A list that a repository could shorten would be changed by the agent that works there.

The line is read by the reader that the guard of a main session uses, so a request text, a goal or a heredoc that only names a command passes.
In doubt the two guards part ways.
That of a main session lets through what it cannot tell, because a wrong refusal stops work that is allowed.
This one refuses it, because a wrong refusal costs a question and a wrong pass costs money.

**A question is asked only for a line that shows what is bought.**
Two payments in one line, a loop, a pipe and a word that an expansion makes are refused without a question, since the user would say yes to something that the line does not say.
An expansion is free in a header of `curl` and in an assignment before the program, because a secret stands there and may not be written out.

**A command behind a program that runs it is read from a closed list of such programs.**
Agents put `nice`, `caffeinate` or `xargs` before a long step by habit, so a payment behind one is a mistake that happens and no attack.
Taking every word of a line for a program that may run was rejected, since a commit message or a search in plain words would then be a payment.
Of most programs the guard does not know which options take a value, so it tries both readings, and a wrong one costs a question at most.
What `xargs` adds to a command cannot be shown to the user, so nothing is asked there.

`terraform apply` buys what its providers sell, so the guard reads the lock file of the folder.
It lets an apply through when each provider is one known to be free, and refuses with any other provider and where it can read none.
A list of the providers that cost money was rejected: a new one would pass.

## It holds when kalfa does not

The guard is part of the Core, because a Module can be off.

**A fault after a match refuses, and every other fault still stops nothing.**
Claude Code runs a call whose hook fails or takes more than ten seconds, so for a payment the usual rule, that no fault of kalfa stops a session, would be the hole.
The shim therefore knows the patterns itself.
On a match it waits eight seconds at most for Node, and without a whole answer it refuses.
It takes the patterns from the build and from the event table, also from an old one, and a command that matches none starts no Node for the guard.

Claude Code has a setting that blocks the call when a hook fails.
It was rejected because kalfa has one hook for all commands: any fault of kalfa would then stop every command of every session.

Machine settings that cannot be read take the user's own entries out of the list, while kalfa's own still hold.
Refusing every command until the file is right was rejected, since the command that repairs it would be refused too, and each session start says that those entries do not hold.

The host is asked last, after every other handler, so no yes is spent on a call that another guard refuses.

## What it does not catch

It stops a mistake and no attack.
A way to pay that is not on the list, a file that changes between the yes and the step, a cost that comes later, a program outside an agent's session, an amount that the agent named wrongly and an agent that means to get round it all get through, and [the contract](../contract.md#a-step-that-can-cause-a-payment) names the cases.
What holds there is outside of kalfa: no agent has a key that can buy, and the user unlocks one for each purchase.
