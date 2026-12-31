---
name: request
description: Asks another Agent for work it owns, and works the requests of this session's Agent, through kalfa request threads (ADR 0005); each thread has its own request session, which answers a small request itself and gives a larger one to a worker session. Use when a prompt starts with "kalfa request <id>" or "kalfa request result", when the end of a request or what came back on one comes as background with a prompt, when the session start lists request threads or names a request or main session, or when the work needs a change in a repository or live system that another Agent owns, or a decision that needs its context.
---

# Request threads

An Agent changes only what it owns (`kalfa agents list` shows who owns what).
A change in another Agent's repository or live system, or a decision that
needs its context, goes to that Agent as a request; a lookup stays local, since
any repository may be read. Never carry such work through the user as a
brief to paste, and never use the harness's own cross-session messages for it:
the thread is the record.

## Ask

```sh
kalfa agents request new --to <agent> --summary "<one line>" <<'EOF'
What: the change or the decision, precise enough to act on.
Why: what it serves here.
Where: the commit, branch or file it builds on.
Proof: what the answer must show (a merged commit, the live object).
EOF
```

Do not wait in the turn: go on with other work, or end it. A worker, a request
and an orchestrator session get the answer as a later prompt. In a session the
user talks to (a main session, or one with no role) nothing is typed: a request
session of this Agent answers the questions and checks the answer, and it has
only the thread, so write down what it needs for that. Only the end of the
thread comes here, with the user's next prompt (the end of a request, below). A
request made while this session works on a taken thread is one hop further in
its chain; if the session works on more than one, name the one it serves with
`--for <id>`. The fourth request in a chain waits for the user; tell the user
its id, never release it.

An owner asks for the parts of its work that other Agents own: an orchestrator
session, or a worker, which leads its Task from the first part that it starts.
Each request becomes a part of that Task and is the first of its chain, and the
questions and answers come to that session as prompts. What changes later is a
reply in the same thread, not a new request (the orchestrator and the worker
skill).

A part starts no parts, so a worker that another owner started sends no request:
it says in the close of its Task what it needs from which Agent, and its owner
asks. The owner of a thread's work is its request session. It asks with `--for
<id>` what a worker of the thread needs from another Agent, so the chain of
requests stays whole.

## In a conversation

A conversation is a talk with the user that belongs to no Agent; its session
start says so. It asks with the same command, one request for each Agent that
owns a part, and only after the user said yes to that request. No request
session stands in for it: each question, each answer and a drop wait here, and the
user's next prompt brings them as background ("What came back on the requests of
this conversation …"). None starts a turn. Act on the user's prompt first, then:

1. Read the thread: `kalfa agents request show <thread>`.
2. A question: answer it with `kalfa agents request reply <thread>`, the answer
   on stdin. When it is the user's to give, ask them first.
3. An answer: check its proof yourself, once at most, then `kalfa agents request done
   <thread>`, or `reply` with what is still missing.
4. Tell the user the outcome in a few lines. Start a next step only where it has
   their yes already; otherwise ask.

Only the conversation that asked can reply, say done or drop. It starts no
workers and takes no request.

## Where a thread is worked

Each thread has sessions of its own. A nudge goes to a live session on the
thread for its side (the asking session, the session that took it, or the
request session kalfa started for that side), but never to one the user
talks to; when no other lives, kalfa starts a request session in the Agent's
store with the nudge as its first prompt. So a request never lands in a session
that works on other work.

- On machines that share their memory a new request session starts on the
  machine in use only, the one where the user typed last. `kalfa agents request new`
  says so when the thread waits for that; nothing is wrong then.
- A thread that a session on another machine has ("taken on …" in the list) goes
  on there. To go on with it here, after the user's yes: `kalfa agents request nudge
  <id> --here` starts a request session for that side, and `kalfa agents worker --for
  <id> … --here` a worker on the Task it has. Without `--here` both change
  nothing and say what is known of the other side.
- A request session works its side of its one thread and nothing else. When
  the thread is done or dropped, its work is over: start no new work. It ends by
  itself, at the latest once the user has seen how the request ended.
- A main session, or a session with no role, takes or works a thread only when
  the user asks, and the nudges of that thread still go to a request
  session. Its session start lists the Agent's threads for the user's view;
  their own sessions are nudged again.

## Short ids

Each side of a thread has a short id, such as `m3e3`, which names the request
session of that side (`kalfa agents request list` shows both). The user refers
to the session by it. When you get one, run `kalfa agents find <short id>`: it
gives the thread or the Task, its state and its session. When two have the id,
ask the user which one is meant. In text for the user name a session by
its name in the session host (`find` gives it) and its short id, never by the
host's id of the session.

## Receive

A prompt "kalfa request <id>: Agent … asks …" is a request to this session's
Agent, in a request session started for it.

1. Read it: `kalfa agents request show <id>`.
2. Take it at once: `kalfa agents request take <id>`. The take is the proof of
   delivery; a thread not taken is nudged again.
3. Ask when something is missing: `kalfa agents request ask <id>` with the question
   on stdin. End the turn; the reply arrives as a later prompt. When the session
   that asked is a worker, an orchestrator or a request session that still has
   work, this request is a part of that work and that session is its owner (the
   first prompt says so). Then ask it everything that you would ask the user, with
   the background, the options and a recommendation, and never send the user to
   another session. In booster the harness's question tool is refused meanwhile, and
   a question at the end of your turn reaches the owner too.
4. Choose who does the work. Do it in this session when it is small: a
   lookup, a decision from this Agent's context, or a change of a few steps
   that you finish and prove here. Give it to a worker session when it is
   larger: a branch with tests, a pull request, or work that would fill this
   session's context. This session runs in the store's checkout, which another
   request session may share: check the checkout before a change there.
5. Note each step in the thread: `kalfa agents request note <id>` with the step on
   stdin (what you found, the worker you started, what waits for the
   user). A note nudges no one; the asker and the user read it there. A
   step that comes after the answer goes there too, also once the thread is done.
6. Do the work under this Agent's own rules: a step that needs the user's
   yes (infrastructure, payments, secrets, a push or a merge) still waits for
   it. Note that it waits, and tell the user. When this request is a part, leave the
   step to the owner, with its exact command, in the question or the answer: the
   harness's check does not take a yes that an agent passed on. Once the owner has
   ended, the user is asked here as before.
7. Answer with the proof: `kalfa agents request answer <id>` with what was done and
   its proof on stdin (the merged commit, the live object, the command and its
   output). When the proof waits for CI, start the wait as a background command
   whose end wakes the session (the skill `wait-for-ci`, where there is one),
   end the turn, and answer after the merge. When the answer turns out wrong, or
   more of the work is done, answer again: until the thread is done, that nudges
   the asker as the first answer did. When work is left after the answer (the
   user's yes came later, say), do not answer only to go on: do it here when it
   is small, or start a worker for it (below), then answer again.

Work that is not this Agent's: drop it with the owner's name,
`kalfa agents request drop <id> "<why; whose it is>"`.

## Give the work to a worker

```sh
kalfa agents worker --for <id> --branch <type>/<name> "<goal>" \
  --done-when "<what is true when the worker's Task is done, and its proof>"
```

The worker works in this Agent's repository. The command makes a worktree next
to its main checkout on the new branch (from origin's default branch; `--base
<ref>` for another start), starts the worker's Task there with the thread in its
record, starts the worker session through the session host with the Task as its first
prompt, and notes the worker in the thread. Work that has no file of the
repository as its result, such as a diagnosis, a measurement or a live step,
gets `--name <name>` in place of `--branch`: no branch and no worktree, and the
answer stands in the worker's Task Record. Do not wait in the turn. Write the
Done when line so that the answer to the asker can rest on it; the worker's own
rules still hold (the worker skill says how it works).

When the worker's Task closes, its result is noted in the thread and a prompt
"kalfa request <id>: the worker's Task <task> closed …" comes to this session
(or to a request session for the thread, when this one has ended or is one the
user talks to).
Read the result (`kalfa agents request show <id>`, and the Task's brief), check its
proof yourself, then answer the thread with that proof. When its Done when did
not hold, start another worker for what is left, ask the asker, or drop the
thread with the reason.

A worker can start for an answered thread too, until the asker says done. The
same command takes the answer back first: the thread is taken again, a note says
why, and the asker is not nudged, since it has nothing to do before the next
answer. So answer again once the work is done, also when the worker did not
start. In a done thread the command refuses: the asker checked the answer, and
what is left is work of this Agent's own or a new request.

When a worker closes in a thread that is answered already, the prompt says so:
answer again only where the result changes the answer or adds to it. In a done
thread the result is noted too, and it goes to the Agent's main session, since
the thread has no session any more.

A worker of the thread asks this session and not the user, since this session is
its owner. "booster part <id> asks: …" brings its question, and "booster part <id>
stopped: …" says that it ended its turn with its work open. Act on both as the
orchestrator skill says under "Act on a result": answer from the thread and this
Agent's context with `booster prompt <id> '<answer>'`, else ask on: the session that
asked (`kalfa agents request ask <id>`) where this request is a part itself, and the
user here where it is none.

## Check

A question or an answer comes to the asking session, or to a request session
of the asking Agent when the asking session has ended or is one the user
talks to; the thread holds what was asked and why.

A prompt "kalfa request <id>: Agent … answered …": read the answer, then check
its proof yourself (the commit is on the default branch, the live object holds
the change). Then `kalfa agents request done <id>`, or `kalfa agents request reply <id>` with
what is still missing. When either is refused because the receiving Agent took
its answer back, its work goes on: do nothing, end the turn, and check the next
answer, which comes as the first did. The done tells the session that asked,
where the user talks to it, and that session checks no more. A question:
`kalfa agents request reply <id>` with the answer.

## The end of a request

In a session the user talks to, the end of a request it sent, done or dropped,
starts no turn. It waits, and the user's next prompt brings it as background
("Work that ended while this session waited …"). Act on their prompt first. Then
read the thread (`kalfa agents request show <thread>`) and tell the user the
outcome in a few lines, or the reason of a drop. A done request needs no second
check, since the request session of this Agent checked its proof. Start the next
step only where it has the user's yes already; otherwise ask. A session that took
a thread for the user learns of a drop in the same way, and stops its work first.

It comes once. A session that marks a thread done or drops it itself is told nothing.
