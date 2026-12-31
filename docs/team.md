---
type: how-to
title: Work for each other
---

# Work for each other

Your workstation can work for the people you work with while you are away, and theirs for you.
A piece of work that you give to somebody's machine is an *errand*: an issue in a private repository that you share.
[ADR 0009](adr/0009-errands.md) says why it is made this way.

## Set it up

One of you makes the repository, in a folder where `gh` has the login that you want to use:

```sh
kalfa team join <organization>/<name> --make
```

Everybody else joins it, on each of their machines:

```sh
kalfa team join <organization>/<name>
```

Nothing is open yet, and you can give errands to others already.

## Open your machine

Run this in a terminal of your session host, such as Casterm, so that kalfa knows where agents start:

```sh
kalfa team open --to <person> --for "github.com/<organization>/*" --login <login>
```

- `--to` names a person on GitHub, and stands once for each.
  Your own errands are always taken, so you can write one on your phone.
- `--for` names projects by their keys.
  kalfa has to know a checkout of each, which it does once a session started in it.
- `--login` says what the agents run on.
  Work for others spends the account, and not every provider allows that for a subscription, so kalfa does not choose for you.
  `CASTRO_ACCOUNTS=<name>` is an account of Castro's, `CLAUDE_CONFIG_DIR=<folder>` a login of Claude Code's of its own, and `own` is your usual one.
- `--shut` names further folders that the agents can neither read nor write.
  Your documents and the checkouts of all other projects are shut by themselves.
- `--dry-run` shows the terms and opens nothing.

From then on `kalfa team close` closes the machine, and `kalfa team open` alone opens it again on the same terms.
Leave a laptop on its charger with the lid open, or it sleeps.

**Open it only to people you would lend the machine to.**
Behind the walls an agent still has your logins, since no work goes on without them.

## Give an errand

On GitHub, also on a phone, make an issue in the repository:

- its title says what to do, and begins with the name of the project: `casterm: the tabs flicker as a theme changes`
- what else there is to know stands below
- it is assigned to the person whose machine should do it

In a terminal it is one line, and your agents can do it for you:

```sh
kalfa team ask <person> "the tabs flicker as a theme changes"   # for the project you are in
kalfa team list                                                 # who is open, and what goes on
kalfa team wait <number>                                        # ends as it asks or answers
```

The label says where it stands.

| Label | Means |
|---|---|
| `waiting` | No machine has taken it yet |
| `working` | An agent works on it |
| `asks` | It waits for your words; write a comment |
| `answered` | It has its answer; close the issue, or write what comes next |

Whatever you write goes to the same agent.
Close the issue and its session ends.

## See what your machine does

Every errand has a session of its own in your session host, and a Task on your list of work whose goal says for whom it is.
You can look at it, write into it and close it as any other.
What the watcher did is in `~/.local/share/kalfa/team/watch.log`.
