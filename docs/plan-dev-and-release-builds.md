---
title: "Two kinds of builds: a dev build for the Operator's machines, a release for everybody"
description: "The Operator's machines follow develop by themselves with dev builds that they make, try and take back; everybody else follows the releases; and one rule for shared data keeps the way back to the release open."
type: plan
status: active
topics: [agents, tooling]
---

A release waits for a yes, the full checks and a review, as the
[release specification](https://github.com/kinesium/.github/blob/main/RELEASES.md)
says. That is right for the people who install one, and too slow for the person who
works on the app. This Plan gives the Operator's machines a second way to a new build,
for every app, and leaves the releases as they are.

## What it is for

The Operator wants "the most rapid development flow i can get", with releases that are
"stable and tested out", and no machine that falls behind while the work is on the
other one.

The build was never the slow part: kalfa takes about a second and booster about
thirteen. The CI of a pull request takes about three minutes. The wait came after the
merge, where a change of kalfa needed days to be in use. An install was a step by hand,
and one from `develop` asked for the full checks on a Mac first.

## The statements

`a change → a try, when it is wanted → develop → a dev build on the Operator's machines → a release → everybody`

1. An app has two kinds of builds, `[dev, release]`. A dev build is the newest `develop`. A release is one commit of `develop` that passed the full checks and the review.
2. A dev build is only for the Operator's machines. It has no number, and nobody publishes it. Everybody else gets only releases.
3. A machine follows one kind for each app. The default is `release`, and the Operator sets `dev` once on each of their machines.
4. A machine makes its dev build itself, from a copy of the source in which nobody works. The change passed its CI. There are no full checks and no yes for each build, and it does not matter who merged the change.
5. A machine looks for a newer build when booster starts, after a wake, when the network returns, and each minute while the window is open. The order is kalfa, the memory sync, booster. So a machine that was off is up to date before it touches shared data.
6. A new build is on trial, and it `[holds, falls]`. When it falls, the version before runs again, the Operator gets a message, and that commit does not come back.
   - kalfa runs in an empty home first, and reads the real memory without a write.
   - booster holds all sessions for one minute.
7. A try is a build of a branch before its merge. One command starts it, on one machine. It ends when the branch is in `develop`, or with a click.
8. Shared data is all that two builds or two machines read: the memory, the files of booster, and what kalfa and booster say to each other. A build writes only a form that the newest release can read. So a new form comes in two steps: a release that reads it, then a change that writes it. The way back to the release is open at any time and loses nothing.
9. What a build is depends on where the app runs, `[the Operator's machine, a server, a phone or a browser]`.
   - The Operator's machine (kalfa, booster, later symbiosis): as above.
   - A server (such as doma): the dev build runs on the Operator's machine with test data of its own. The release is the deployment. It comes from a merge into `main`, with the Operator's yes, and daily work is on `develop`.
   - A phone or a browser (such as pult): the dev build stands beside the release, with a name and data of its own.
   - A repository without a program that is released, such as infra, has neither kind.

## The cases

- **A change of booster that is wanted now.** Before the merge it is a try, in about 15 seconds. After the merge the dev build is there in one or two minutes. It runs after a click, or by itself once nobody has touched the window for five minutes.
- **Two merges close together.** The machine takes the newest one and never builds the other. A change of pages alone makes no build.
- **A dev build of kalfa that is broken.** The trial stops it before a session meets it. When the trial misses the fault, one click brings the version before. That restores the program and not the content: what a faulty build wrote into the memory is taken back with `kalfa memory undo`.
- **A new form of the memory while the other machine is off for two weeks.** The form is written only after a release that reads it. The machine that comes back gets the newest kalfa first and syncs after that. Without the network it works on with its last state.
- **An urgent repair that was released from `main`.** It reaches the dev builds when it is merged back into `develop`.
- **A person who installed a release.** Nothing changes. They never see a dev build, and their data has no form that their release cannot read.

## What changes

- The Operator's machines no longer follow `main`. `main` still holds only releases, and every other machine still follows them.
- An install from `develop` no longer waits for the full checks on a Mac. The version before is one click away, and the release keeps every check. The CI of a pull request stays as it is.
- The live kalfa moves out of its checkout into the folder of versions that `install.sh` uses already. No build in a checkout can then go live, and the version before is still there.
- kalfa updates itself on these machines. The [sync in booster](plan-sync-in-booster.md) rejected that, because kalfa was then built again under open sessions. Now a new build gets a folder of its own, and one switch makes it the live one.
- A local version of booster is replaced by a newer dev build on a machine that follows `dev`. Until now a local version was never replaced by itself.
- The release specification does not change.

## The steps

The design has the Operator's yes (2026-12-30). kalfa builds steps 1 to 3 and booster
steps 4 and 5, which reach booster as a request to its Agent. Step 1 is the riskiest
slice, so the ADR is written after it.

**Done when:** a change that is merged into `develop` of kalfa or booster runs on both of the Operator's machines with no command typed; a machine that was off for days is up to date before its first sync; a build that is broken on purpose falls and the version before runs again, in kalfa and in booster; and the way back to the newest release keeps every record and every session.

- [x] **1. kalfa: a dev build with a way back.** One command builds a commit from a source copy of its own into the folder of versions, tries it, switches to it, or goes back. Seen in a throwaway home with a broken build that no session meets. Done: `kalfa setup update` ([ADR 0009](adr/0009-dev-builds.md)).
- [x] **2. kalfa: the guard of the shared data.** CI refuses a change that writes a form of the memory that the newest release cannot read. Seen with a raised format number that passes only after a release reads it. The forms that it does not see are named in [how kalfa is released](releases.md#the-way-back-to-a-release).
- [x] **3. kalfa: the first machine follows `dev`.** One last install by hand, with the Operator's yes: a release went into the folder of versions, and the command, the hooks and the skills left the checkout. The guard of `npm run build` stays for a checkout that somebody runs by `kalfa setup link`, and finds nothing live in any other. The [README](../README.md#developing) and [how kalfa is released](releases.md) say how a maintainer's machine follows `develop`. Seen on that machine on 2026-12-31: release 0.4.0 was in the folder of versions in 1.3 seconds, with its download. After that the command, the hooks, the status line and the skills led there, `kalfa setup doctor` and a sync with the real remote ended well, and every session that was open ran on. An open session took the new hooks at once, while a sync process that was in the background since before the move still ran from the checkout. The first dev build was live at 09:36 that day, after the network came back. Whether it came by itself or by hand is not known.
- [x] **4. booster: its own dev builds.** A machine on `dev` builds the newest `develop` whose CI is good and takes it over after a click or a quiet window. One command makes a try of a branch. Seen in throwaway homes on one Mac, with local repositories in place of GitHub: a commit of `develop` ran 1.6 seconds after a click, and the next one by itself once the hands rested. One that was broken on purpose fell and did not come back after a restart, and a try ended once `develop` had its branch. Done: `booster follow` and `booster try` ([booster's plan](https://github.com/kinesium/booster/blob/develop/docs/plan.md#13-releases-updates-and-the-takeover), part 13, steps h and j).
- [x] **5. booster: kalfa first, then the sync.** At its start, a wake and the return of the network booster brings kalfa up to date, syncs, and then looks at itself. The sync waits five minutes at most and then runs with the live kalfa. Seen in throwaway homes with an old kalfa on the same Mac (step 6 says what a real machine showed): at the start and after a wake with the window open, the switch of kalfa came first, then the sync by the new kalfa, then booster's look at itself, all within three seconds, and no older kalfa synced in between. The sync still came with the live kalfa when the new one was broken, when GitHub was away, and after the limit, which was 20 seconds there. On a machine whose kalfa follows `release` the click "Update kalfa" stays as it was. Done: [booster's plan](https://github.com/kinesium/booster/blob/develop/docs/plan.md#13-releases-updates-and-the-takeover), part 13, steps i and j.
- [ ] **6. The proof on both machines.** The Done when line above. Both machines run the release 0.4.0 or newer from the folder of versions since 2026-12-31, each after one install by hand with the Operator's yes. On the second one booster follows `dev`, and `dev` for kalfa is the step after this one. Seen on the first machine that day, where booster follows `dev` too: it woke from a real sleep with no network, and each sync until the network came back still ran with the release and found no remote. Then the dev build of kalfa went live, and the first sync that reached the remote started after it. Seen on the second one: its old kalfa could not read the newer form of the memory and said so, and the first sync after the install ended in step. Not seen yet: a dev build on the second machine, and there the new kalfa before the first sync with no command typed; a dev build of booster that a machine makes by itself outside a throwaway home; and a change that goes from its merge to live with no command. A build that is broken on purpose, and the way back with every record and session, were seen in throwaway homes only.
- [ ] **7. The other apps.** Each Agent brings its app to statement 9 when its next work starts: `develop` and a deployment from `main` alone, or a dev build beside the release.

## The Operator's decisions

- **The newest release reads a new form first.** The other choice was that only the dev build before has to read it. That is faster, but a machine could not go back until the next release came out.
- **Every change in `develop` comes by itself, whoever merged it.** The other choice was one click for the changes of another maintainer.
- **Server apps get `develop`, and only `main` deploys.** The other choice was to leave them as they are, where each merge leads to a deployment.

Rejected:

- Nightly builds on GitHub, because each merge would need a macOS runner there and take longer than the build on the machine.
- A dev and a stable version side by side, each with its own data, as [VS Code](https://code.visualstudio.com/docs/configure/settings-sync), [Firefox](https://support.mozilla.org/en-US/kb/dedicated-profiles-firefox-installation) and [Zed](https://zed.dev/faq) have them, because the sessions and the memory would be in two parts. For an app on a phone or in a browser this is the right form, since nothing is shared there.
- More releases, because each one needs a yes and the full checks.
- The newest release on every machine by itself, with no dev build, because a change would still wait for a release.

The two steps of statement 8 are the [parallel change](https://www.martinfowler.com/bliki/ParallelChange.html): expand, migrate, contract.
