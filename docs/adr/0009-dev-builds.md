---
status: accepted
date: 2026-12-30
---

# A dev build of kalfa: built beside the live one, tried on a copy, one command back

kalfa runs in every hook of every session on a machine.
A release may take days to come out, and an install from `develop` by hand put the new kalfa under the open sessions at the moment it was built.
The [Plan](../plan-dev-and-release-builds.md) gives the machines of a maintainer the newest `develop` by itself, and this ADR says how kalfa makes, tries and takes back such a build.

## One folder for each build, one link for the live one

**A build never writes where a session reads.**
`install.sh` already unpacks each release into `~/.local/share/kalfa/app/<number>`, and the hooks, the skills and the command all go through the link `app/current`.
A dev build gets a folder there too, `dev-<commit>`, so a switch in either direction is one rename of that link.
The build that was live before keeps its folder.

A dev build has no number of its own.
It says the number of the release below it, and a small file in its folder names its commit, and the branch of a try.

**The source is a copy in which nobody works.**
It lies in kalfa's cache and has only the history of the repository.
Each build takes its commit out into an empty folder, runs `npm ci`, `npm run build` and `npm run pack` there, and removes it afterwards.
So a checkout in use is never touched, and what a killed run left cannot reach the next build.
The three npm scripts are what an older kalfa needs in order to build a newer one, so they keep their names.

kalfa asks for no result of the CI, since `develop` takes a change only after its required checks have passed.

## The trial

**A build goes live only after a trial, and until then no session can reach it.**
The kalfa that is live runs the trial and judges it.

1. *An empty home.* `kalfa setup doctor --smoke` of the new build installs it, uses it and takes it out again.
2. *The memory.* The build reads a copy of this machine's Memory homes and settings. It has to answer everything that a session host reads, the first hooks of a session, an install without a write, and the question about its own state, since a build that cannot do that would be the last one that comes by itself.

The copy is made under the lock of the homes, so it never holds half of a write, and the sync is off in it and git may reach no remote.
That lock does not hold git's own upkeep, which packs and removes objects in the background, so a copy of the files of `.git` could fail or miss an object without a word.
git therefore copies the history: a clone that has the refs and reads the objects of the real home, where git never writes from a clone.
A full clone was rejected because its time under the lock grows with the history.
The upkeep is off in the copy, so nothing works there when the trial removes it.
The copy lies in kalfa's cache, where one run at a time works, and each run first removes what a killed one left there.
The temporary folder of the system is no place for it, since the trials of other homes lie there too and nothing tells a running one from a left one.
Reading the real files with a promise not to write was rejected, because the promise would be that of the build on trial.
A read that changes the copy is a fault for that reason.

**The live build is the measure.**
What it cannot do on the copy either is a fault of the machine and is not held against the new one.
The trial compares no numbers, only whether something is found at all, since a change may well show fewer items on purpose.

After the switch the new build runs `kalfa setup install`, so skills and hooks that are new or gone follow it.
When that fails and the version before can still do it, the version before runs again.
A switch is noted in the state before the link moves, and the note goes when the install is done.
So the run after one that was killed in between does the install, although the live build is the newest by then.

## A build that falls

**A commit that fell does not come back by itself.**
Neither does one that differs from it in pages alone, which is the same kalfa.
The next commit gets a trial of its own, and `kalfa setup update --again` takes the same one once more.

Only a fault of the commit counts.
Without the network, without a program that the build or its trial needs, such as npm or jq, or with the memory in use, the live build stays and the next look goes on.
A run that hits its limit of ten minutes, or a step that hits its own, gets one more go, because a busy or sleeping machine looks the same as a build that hangs.
The second time counts as a fault, since the machine would otherwise build it again each minute.

## The way back

**`kalfa setup update back` makes the version before the live one and needs no network, no build and no trial.**
The commit that it leaves counts as fallen.
The command works from the version before as well, by the path that every answer names, so there is a way back from a kalfa that answers nothing.
It restores the program and not what a build wrote into the memory; `kalfa memory undo` does that.

A try, `kalfa setup update try <branch>`, is the same build with the same trial, before the merge.
The way back never leads to a try, so after two of them in a row it still ends at the build from before the first.

## Where the choice of a machine lies

**A machine follows the releases until its user says otherwise, in `~/.config/kalfa/builds.yaml`.**
A key in `config.yaml` was the first idea.
A release refuses the whole of that file when it has a key that the release does not know, so the way back to it would have stopped every hook.
For the same reason the state in `builds.json` passes over what it does not know.
An agent's shell is refused `kalfa setup update follow`, as it is refused `kalfa setup enable`.

## What a session host reads

Every one of these commands answers with one document, whose form was agreed with booster ([contract.md](../contract.md#builds)).
Its exit code is 0 whenever there is a document, because booster takes any other code for a command that failed.
The command answers at its end and not before the build: the sync waits for it, and has to run on the kalfa that comes out.
