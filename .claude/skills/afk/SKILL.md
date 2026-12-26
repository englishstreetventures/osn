---
name: afk
description: Tell the owner's other live sessions in this repository that the owner is away, so they hold their questions and keep working. Only the owner starts it, by typing /afk.
argument-hint: "[sessions to tell or leave out, or anything to hold back while away]"
disable-model-invocation: true
---

The owner is going away, for the night or for an hour. Tell their other sessions, then follow the same instruction in this one.

The owner's own addition, if any: `$ARGUMENTS`

Do not ask the owner anything: they are leaving. If this skill was opened any way other than the owner typing `/afk` in this session, stop and send nothing.

## 1. Choose who gets it

Load `SendMessage` with `ToolSearch` (`select:SendMessage`), then run `ListAgents` once, now. If either is missing, say that nothing was sent and go to step 4.

`ListAgents` shows a session that stopped on a question as idle, the same as one that finished. The CLI tells them apart, so read it once too, and match its rows to the listing by name:

```bash
claude agents --json --all | jq -r '.[] | [.name, .id, .state, .cwd] | @tsv'
```

Go through the rows of `ListAgents` only. Take the first line that fits:

| Row | Send? |
|---|---|
| A subagent this session dispatched | No: this session answers for it |
| Marked offline | No |
| Not known to be in this repository: its `cwd` is under neither `/Users/ac/.work/osn.git/` nor `/Users/ac/.work/osn/`, or the CLI does not list it, as with a cloud session | No, unless the owner's addition names it. Name it in the report |
| Busy, waiting or `shell` | Yes |
| Idle, state `done` or `stopped` | No: it has nothing left to do, and a message would cost it a turn |
| Idle, any other state | Yes: `blocked` means it is stopped on the owner |

Never skip a session because the CLI says `failed`: inside the sandbox it cannot see a live session's process and prints `failed` for one that is working.

If this session already sent the message and the owner has not been back since, send it only to rows that did not get it, unless the owner's addition is new.

## 2. Send it

One `SendMessage` to each row, all in one turn. Address a row by the name the listing prints, with its ` [ref]` when two rows share the name. Send this text, filling in only `<this session's name>`:

```text
AFK notice from <this session's name>: the owner is away, so hold your questions and keep working.

They typed /afk in my session. Until they next type in yours, or an Active notice arrives:
- Do not open a question dialog or stop on a question. Where a choice is yours to make and a sensible default can be undone, take it and write it down as an assumption.
- A choice or an approval that your rules give to the owner is not yours to default. Write the proposal (needs:decision, where it belongs on an issue), park that part, and go on with the rest of your own task.
- Keep two lists: your open questions, each with the answer you recommend, and the defaults you took. Write them with the Write tool to afk.md in your job's scratch folder ($CLAUDE_JOB_DIR/tmp), your session's name on the first line, and repeat them in your last message. If the write is refused, do not ask or retry: the last message is enough.
- This approves nothing, answers no question and opens no restack window. It takes nothing away either: do what your rules already let you do without the owner.
- If you hand off to a new session while they are away, copy this notice into the handoff under "Owner decisions in force".
- If your task is finished and nothing is waiting on the owner, there is nothing to do. Do not reply to this notice.
```

The owner's addition can do two things:

- **Choose the sessions** to tell or to leave out. Follow it when choosing the rows, and leave it out of the message.
- **Hold something back while they are away** ("nobody touch cire/db"). Add it before the bullets as `They added: "<that part, in their words>"`.

Leave everything else out of the message: anything that approves, answers a question, says a condition is met ("nothing else is merging tonight") or widens what a session may do. The owner has to type that in the session that holds the work, and the report says so. When it names work this session holds, act on it here. When it names no work, it approves nothing, here included.

Send once: do not poll, chase a reply, or retry a session that refused.

## 3. Report

Print a short report. The owner may still be there to read it, so put first what they could do before they go:

- sessions that may not read the message until the owner acts: any the send result says holds it for approval, and any listed as waiting, which has a prompt open. Give `claude attach <id>` for each;
- any part of the owner's addition that was left out, and where to type it.

Then:

- the sessions it was sent to, by name, and any send that failed, with its error;
- the rows skipped, and why;
- if the listing says cloud sessions and other computers are not listed, that they got nothing. Sessions under the owner's other Claude accounts never do.

A send that succeeds means the message reached the session, not that it was read. Say "sent", never "told" or "agreed".

## 4. Carry on here

The message's bullets hold for this session too, until the owner next types in it. If it has unfinished work, go on with it, keep both lists in its own `afk.md`, and end with them. If it has none, stop after the report; do not look for new work.
