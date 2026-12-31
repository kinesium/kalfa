---
type: reference
title: How kalfa is released
---

# How kalfa is released

kalfa follows the [release specification of kinesium](https://github.com/kinesium/.github/blob/main/RELEASES.md).
Daily work is on `develop`, and `main` holds only what was released.
A machine gets the releases until its user says otherwise, and a maintainer's machine follows `develop` with dev builds that it makes itself ([ADR 0009](adr/0009-dev-builds.md)).
A dev build has no number of its own, needs neither of the two results below, and nobody publishes it.
This page has what the specification leaves to each project.

## What kalfa declares

The maintainers are the two owners of the GitHub organisation [kinesium](https://github.com/kinesium).

The number is the `version` in `package.json`, and `package-lock.json` has the same one.

The full checks cover the two platforms that kalfa ships for.
On Linux they are the CI of the release commit (`.github/workflows/ci.yml`).
On macOS they are `npm run check:macos`, on a Mac with Node 24 and Node 22: the types, every test, the build, and the built kalfa in throwaway homes.

A release has three files: `kalfa-<number>.tar.gz`, which is the package, `kalfa-<number>.tar.gz.sigstore.json`, which is GitHub's signed statement of the workflow, the tag and the commit it was built from, and `install.sh`.

## The review

The review reads everything since the last tag as one change.
It looks first where a fault costs the most: data that is lost or changed in the Memory home, the Notes and the Task Records; the locks and time limits of the sync; settings and files of the user that kalfa writes; the commands and JSON that a harness or a session host reads, as [the contract](contract.md) and its `protocol` number promise them; the guardrails, when they let through what they are there to stop; and the release pipeline, when it can publish without both good results or with other files than were judged.
A fault in one of these is bad, and so is personal content in the repository or the package.
A fault is proved by a run in a throwaway home, never against one that is in use.

## The two results

Both are written for the full id of the release commit, by someone with write access and a login in `gh`:

```sh
npm run release:checks -- <commit>
npm run release:review -- <commit> good "<one public sentence>"
npm run release:review -- <commit> bad "<one public sentence>"
```

`release:checks` fetches the commit from GitHub into an empty folder and runs its own `check:macos` there, which takes about 20 minutes.
It writes good only when every check passed and the CI of the commit is green, and bad when not.
A CI that left a test group out, as it may in a pull request, is no proof for a release: unless another run on the commit left none out, the command writes nothing and says so.
It ends with 0 after good, with 1 after bad, and with 2 when it wrote nothing, for example because the machine cannot run the checks.
The lid of the Mac stays open until the command ends: it keeps an idle Mac awake, but a closed lid puts the Mac to sleep all the same, and tests with a time limit then fail without a fault.
So a failure in a run in which the Mac slept writes nothing, and the checks run again; a pass stays good.
`release:review` ends with 0 when the result is written and with 2 when it is not.

When a repair is urgent and the checks or the review cannot run in time, a maintainer sets the result by hand, in their own terminal and with the reason:

```sh
npm run release:checks -- <commit> --urgent "<reason>"
npm run release:review -- <commit> --urgent "<reason>"
```

The command shows the commit, its number and what is missing or bad on it now, and asks for the number of the release.
Only that answer writes the result, which is then good and says `urgent: <reason>`.
With another answer, or without a terminal, as in the shell of an agent, it writes nothing and ends with 2, and no option or variable changes that.
It does not stop an agent that sets out to get around it: one can make a pseudo terminal with `script` or `expect` and type the number, or write the status with `gh`, and GitHub cannot tell an agent from the person whose login it uses.

## The way back to a release

A machine that runs a kalfa from `develop` can go back to the newest release at any time, and shares its memory with machines that run a release ([the plan](plan-dev-and-release-builds.md)).
So kalfa writes only what the newest release can read, and a new form of the memory or of a settings file comes in two changes with a release between them.

For the memory:

1. The first change raises `HOME_FORMAT` in `src/core/memory/home-format.ts` and brings all that reads the new form, with its snapshot.
   `WRITTEN_FORMAT` beside it stays, and kalfa refuses a write that would give a home a higher number.
2. Once a release has that snapshot, the second change raises `WRITTEN_FORMAT`, and what is new goes into use.

For a key of `config.yaml`, `kalfa.yaml` or `module.yaml`, which a release refuses when it does not know it, and with it every command and hook in that place:

1. The first change brings the key and all that reads it, and names it in `ONLY_READ` in `src/core/only-read-keys.ts`, with the number of the newest release, which refuses it.
   `node scripts/settings-keys.ts` writes the snapshot of the keys, `test/fixtures/settings-keys.json`, which a test holds to the schemas.
   While a key is in the list, no command of kalfa puts it into the machine settings.
2. Once a release has the key in its snapshot, the second change takes it out of the list, and kalfa can write it.

A key that a person writes by hand is read at once, also one in the list.
On a machine that may go back to the release it has to wait for step 2 as well.
There `kalfa setup doctor` names such a key and its file: in the machine settings, in the `kalfa.yaml` of the repository, and in the Modules that the user added.
It does so on a dev build and on a try, and only while the number beside the key is that of the build, since a later release from `develop` reads the key.
After an urgent release from `main`, which does not read it, the number is raised by hand.

The CI holds every change to this with `node scripts/release-reads.ts`.
It asks GitHub for the newest published release and for the snapshots in `test/fixtures/home-format` at its tag, and compares them with those of each number that kalfa writes.
A release reads a number whose snapshot it has, because its own tests read a home of each one.
A number that the release does not have is refused, and so is a snapshot that differs from the released one.
Of the settings files it compares the keys, those of the settings of kalfa's own Modules among them, and the values where only listed ones count, such as the number in `schema` or the name of an event.
A key or a value that the release does not have is refused unless `ONLY_READ` names it.
A release from before the snapshot of the keys counts as v0.4.0, whose keys are in `test/fixtures/settings-keys-before.json`.
The check needs no tag and no history in the clone.
When GitHub does not answer it fails and says that nobody knows, and the job is run again.
An urgent repair from `main` and the pull request of a release raise nothing that the newest release does not have, so they pass.

The number covers the files of a Memory home, which are the records, the Rule packs, the Task Records, the Agent registry, the request threads, the Notes and their topics, and what a machine says in its ref of the sync: its state and its unfinished code.
Other forms are shared as well, and the check does not see them:

- **What kalfa and a session host or a harness say to each other**: the answers with `--json`, the changes to Notes that booster sends (`kalfa planner note apply`), and the `protocol` of [the contract](contract.md). The other side is another program, such as booster, so only a check there can say what its newest release reads. The tests here pin the documents, and a field that goes away raises `JSON_SCHEMA`, a number that booster refuses until it knows it.
- **The small files beside a machine's state in the sync** (`about.yaml`, `same.yaml`, `doing.yaml`). An older kalfa passes over one that it cannot read, and nothing depends on them.
- **What a value of a settings file can be** beyond a list of values: its type, its pattern, its smallest and largest number. A release refuses a value outside of its own limits, and nothing but the review looks for one that kalfa takes and the release does not.
- **The state of one machine** (`install.yaml`, `.kalfa/`, the backups of a move, the state of a Module). Nothing compares it with a release, so a way back is proved by a trial.

## The publication

The merge of `release/<number>` into `main` starts `.github/workflows/release.yml`.
It goes on only when `main` has the same files as the release commit, both results are good on that commit, and the number is that of `package.json` and has no tag.
Then it makes the tag `v<number>` and starts itself again at the tag, where it proves the same, builds the package, tries it, signs it and publishes it.
A tag that someone makes at a commit with this workflow file starts nothing. At a commit with another one it can ([what is a rule for people](#what-is-a-rule-for-people)).

When a run fails on the way, it is repeated on GitHub with "Re-run failed jobs".
The whole run again is refused at `main` once the tag is there.
A release that is out is never replaced, and a repeated publication of one ends with an error.
An older number that comes out after a higher one is published without the mark of the latest release, so `install.sh` stays with the higher one.

GitHub refuses the tag from the workflow when `develop` has other files in `.github/workflows` than the release.
So a change there waits until a release that is on its way is out.
When one is in `develop` already, as it can be for an urgent release from `main`, a maintainer makes the tag with their own login and starts the pipeline at it, which refuses what it would refuse at `main`:

```sh
git fetch origin main
git push origin <commit of main>:refs/tags/v<number>
gh workflow run release.yml --repo kinesium/kalfa --ref v<number>
```

## What is a rule for people

GitHub blocks a merge into `main` until the CI and both results are good, also for an administrator, and the pipeline publishes nothing but the merge of a release pull request.
Since 0.4.0 GitHub also locks the files and the tag of a release that is out.
The rest of the specification is kept by the people and agents with write access, and nothing stops one who does not keep it:

- **The approval.** Neither GitHub nor the pipeline looks for it. `main` asks for no approving review, since agents work under the login of a maintainer and GitHub lets nobody approve their own pull request. The comment that names the approval is a record of it and no proof.
- **The two results.** The pipeline reads the newest state of each on the release commit, and not who wrote it or when. So it does not see whether the checks and the review ran, whether the reviewer wrote some of the changes, or whether both came after the approval.
- **A tag made by hand.** GitHub runs the workflow file of the commit that has the tag. Up to 0.3.1 that file started at a tag, without the approval and the results. So a tag with a new number still publishes when it is on a commit whose file is that old one, or one that was changed to do so, and `gh release create` publishes files without any pipeline. Nobody uses either way, and a maintainer makes a tag by hand only in the case above.
- **The releases before 0.4.0.** They came out before GitHub locked releases here, so their files and tags can still be changed, and nobody does.
