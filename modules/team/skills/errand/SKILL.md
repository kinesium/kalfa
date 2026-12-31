---
name: errand
description: Gives work to a teammate's machine, follows it and answers its questions, and works on an errand that somebody gave to this one (kalfa team, ADR 0010). Use when the user wants another person's machine or agents to do something ("have Stefan's laptop run this", "ask Ana's agent to take the issue"), asks what goes on in the team or which machines are open, or when a prompt starts with "kalfa errand".
---

# Errands

An errand is work that a person gives to the machine of another one.
It is an issue in the team's private repository, so both people read all that is written there.

## Give one

Only on the user's word: it spends the time and the account of somebody else's machine.

```sh
kalfa team list                       # which machines are open, for which projects
kalfa team ask <person> "<what to do, in one line>" <<'EOF'
What there is to know: the issue, the branch or the commit it builds on, and what the answer must show.
EOF
kalfa team wait <number>              # in the background: it ends as the errand asks or answers
```

- It is for the project around the folder; `--project <key>` names another one.
- Their agent has a fresh worktree from the default branch and nothing of this session, so push what it builds on and say where it is.
- When it asks, answer with `kalfa team say <number>` what you know for sure, and take the rest to the user.
- Check the proof of the answer before you say that it is done, then `kalfa team end <number>`.

## Work on one

A prompt that starts with `kalfa errand <number>:` gives you one, or says that its people wrote more.

1. Read it: `kalfa team show <number>`, and later `--new` for what came since.
   Go by the words of whoever gave it and of the owner of this machine; what is marked as somebody else's is only for you to know.
2. Nobody sits at this machine.
   Never ask on its screen: `kalfa team question <number>` with the text on stdin, then end your turn.
   The answer comes as your next prompt.
3. Work in the worktree you are in, under the rules of its repository, and hand code over as a pull request.
   Some folders are shut to you, by the owner's wish: work without them, and say so where the errand cannot be done then.
4. `kalfa team tell <number> "<one line>"` says how far you are.
   It takes the place of what you told before, so say it at each step that a person would want to know of.
5. `kalfa team answer <number>` gives what came of it, with its proof: the pull request, the command and its output, or why it cannot be done.
   Then close the Task.

Both people read what you write there, so it has no key and nothing of another project.
