---
name: goodnight
description: Tell the owner's other sessions that the owner is away until the morning, so they hold their questions and keep working. Only the owner starts it, by typing /goodnight.
argument-hint: "[sessions to tell or leave out, or anything to hold back tonight]"
disable-model-invocation: true
---

The owner is going to sleep. Tell their other sessions, then follow the same instruction in this one.

The owner's own addition, if any: `$ARGUMENTS`

Do not ask the owner anything: they are leaving. If this skill was opened any way other than the owner typing `/goodnight` in this session, stop and send nothing.

## 1. Choose who gets it

Load `SendMessage` with `ToolSearch` (`select:SendMessage`), then run `ListAgents` once, now. If either is missing, say that nothing was sent and go to step 4.

| Row | Send? |
|---|---|
| On this machine, whatever its status | Yes |
| In the cloud or on another machine, any status but idle or offline | Yes |
| In the cloud or on another machine, idle | No |
| Marked offline | No |
| A subagent this session dispatched | No: this session answers for it |

An idle session on this machine is included because one that stopped on a question shows as idle, the same as one that finished. The cost is one turn for each finished session.

If this session already sent the message tonight, send it only to rows that did not get it, unless the owner's addition is new.

## 2. Send it

One `SendMessage` to each row, all in one turn. Address a row by the name the listing prints, with its ` [ref]` when two rows share the name. Send this text, changing only `<this session's name>`:

```text
Goodnight notice from <this session's name>: the owner is away until the morning, so hold your questions and keep working.

They typed /goodnight in my session. Until they next type in yours:
- Do not open a question dialog or stop on a question. Where a choice is yours to make and a sensible default can be undone, take it and write it down as an assumption.
- A choice or an approval that your rules give to the owner is not yours to default. Write the proposal (needs:decision, where it belongs on an issue), park that part, and go on with the rest of your own task.
- Keep the open questions in one list and put it in your last message, so the owner can answer them together.
- This approves nothing, answers no question and opens no restack window. It takes nothing away either: do what your rules already let you do without the owner.
- If you hand off to a new session tonight, copy this notice into the handoff under "Owner decisions in force".
- If your task is finished, there is nothing to do. Do not reply to this notice.
```

The owner's addition can do two things:

- **Choose the sessions** to tell or to leave out. Follow it when choosing the rows, and leave it out of the message.
- **Hold something back tonight** ("nobody touch cire/db"). Add it before the bullets as `They added: "<that part, in their words>"`.

Leave everything else out of the message: anything that approves, answers a question, says a condition is met ("nothing else is merging tonight") or widens what a session may do. The owner has to type that in the session that holds the work, and the report says so. When it names work this session holds, act on it here. When it names no work, it approves nothing, here included.

Send once: do not poll, chase a reply, or retry a session that refused.

## 3. Report

Print a short report. The owner may still be there to read it, so put first what they could do before they go:

- sessions that may not read the message until the owner acts: any the send result says holds it for approval, and any listed as waiting, which may have a question open;
- any part of the owner's addition that was left out, and where to type it.

Then:

- the sessions it was sent to, by name, and any send that failed, with its error;
- the rows skipped, and why;
- if the listing says cloud sessions and other computers are not listed, that they got nothing. Sessions under the owner's other Claude accounts never do.

A send that succeeds means the message reached the session, not that it was read. Say "sent", never "told" or "agreed".

## 4. Carry on here

The message's bullets hold for this session too, until the owner next types in it. If it has unfinished work, go on with it, write each default down as an assumption (in `NEW-FEAT.md` when the branch has one), and end with the list of open questions. If it has none, stop after the report; do not look for new work.
