# kalfa

The workflow of your coding agents, in one place for every harness: what they work on, how they should work, what they learned, and what they may not do.

You turn on the parts you want, and they hold in Claude Code, in [Castro](https://github.com/kinesium/castro), in [pi](https://github.com/earendil-works/pi), and in any harness that speaks [kalfa's contract](docs/contract.md).
Work that you leave in one harness goes on in another.
A kalfa is the journeyman who works under the master: the agent works, and you decide.

kalfa is in daily use, and until it has a stable version, anything may change between releases.

## Installing

kalfa runs on macOS and Linux and needs Node 22.13 or newer, and git.

```sh
curl -fsSL https://github.com/kinesium/kalfa/releases/latest/download/install.sh | sh
kalfa setup modules    # what there is, and what is recommended
kalfa setup install    # put it into the harnesses of this machine
```

The first line changes no settings of anything.
`kalfa setup install --harness <name>` puts it into one harness and leaves the others as they are, `--dry-run` shows what would change, and `kalfa setup uninstall` takes it all out again.
Run the first line again for the newest release.
Castro offers kalfa at its first start and installs it for you.

## What it does

Each part is a Module, and none is on unless you want it: `kalfa setup enable <name>` and `kalfa setup disable <name>`.

| Module | Gives you | Recommended |
|---|---|---|
| `planner` | Tasks with their steps, decisions and questions, carried over between sessions; Plans over several Tasks; notes for later | yes |
| `rules` | How agents should work, everywhere or in one project, in the form that each harness loads | yes |
| `memory` | What was learned and decided, found when it matters; `kalfa memory recent` shows what is new | yes |
| `guardrails` | No push to a protected branch, and git commands that throw work away ask first | yes |
| `meter` | How full a session is, what it costs, and a stop before a costly restart; stays out where the harness does this itself | yes |
| `agents` | Sessions that give each other work, each repository with its own | with a session host |
| `sync` | The same memory on your other machines, through a private repository of yours | no |
| `docs` | A log of each change, checked before a pull request | no |
| `herdr` | Agent sessions and workspaces in Herdr | no |
| `infra` | Commands that change infrastructure ask first, with rules for Kubernetes | no |

**Your own Modules**

- `kalfa setup modules new <name>` writes one that works, `kalfa setup modules check` says what is wrong with it, and `kalfa setup modules add <folder or git address>` brings it, or one of somebody else, to your machine.
- A Module is one folder: `module.yaml` says what it is, `module.ts` what it does, and beside them are its skills and rules.
- A repository can name the Modules it wants in `kalfa.yaml`, and never brings code of its own.

**Any harness, any window**

- A harness hands in its events as JSON and gets back what the agent should read, what is refused, and what to load.
- A program that owns the windows, such as Casterm or booster, answers five verbs, and agents start work for each other in it.
- `kalfa setup check` says how a harness or a host keeps to that.

**Yours**

- What kalfa keeps is Markdown and YAML in a git repository on your machine, `~/.local/share/kalfa/memory`, and nothing leaves it unless you turn on `sync`.
- Agents change it only through kalfa's commands, each change is a commit, and `kalfa memory undo` takes one back.
- An agent cannot turn Modules on or off, add one, or mark a decision as yours.

## Where things are

- [CONTEXT.md](CONTEXT.md): the vocabulary; read it first, and use its terms.
- [docs/contract.md](docs/contract.md): how a harness and a session host talk to kalfa.
- [docs/adr](docs/adr/): the decisions that are hard to reverse, and why they were made.
- [docs](docs/): the Plans of what was built and what comes next.
- [src/core](src/core/): what runs the Modules: events, settings, storage and rules.
- [src/contract](src/contract/): the contract; [src/adapters](src/adapters/): the harnesses that cannot speak it.
- [src/cli](src/cli/): the `kalfa` command and the shim of the hooks.
- [modules](modules/): one folder for each Module, with its tests.
- [integrations](integrations/): the extensions of harnesses that kalfa brings.
- [test](test/): the tests that cross Modules; `test/built` runs the built kalfa.

## Developing

The scripts and the tests need Node 24, since they run the TypeScript source; the built kalfa runs on Node 22.13 and newer.

- `npm install` installs the tools.
- `npm run build` builds into `dist`, and `npm run typecheck` checks the types.
- `npm test` runs the tests, and `npm run test:sync` the slow ones of the sync.
- `npm run test:built` and `npm run smoke` run the built kalfa in a throwaway home.
- `npm run pack -- <folder>` makes the file of a release; [docs/releases.md](docs/releases.md) says how kalfa is released.
- `node dist/kalfa.mjs setup link` runs your checkout as `kalfa`, and `setup unlink` ends that. While it does, `npm run build` there builds `main`, the releases, and refuses any other branch unless `KALFA_ALLOW_LIVE_BUILD=1` is set.

A maintainer's machine needs no linked checkout.
It has kalfa installed as above and follows `develop` in place of the releases, so a build in a checkout changes nothing that its sessions run ([ADR 0009](docs/adr/0009-dev-builds.md)):

- `kalfa setup update follow dev` says so, once for each machine. After `follow release` no new builds come, and the first line of the install brings the newest release.
- `kalfa setup update` builds the newest `develop` in a folder of its own, tries it, and makes it live.
- `kalfa setup update try <branch>` does the same with a branch on GitHub, before its merge.
- `kalfa setup update back` brings the version before.
