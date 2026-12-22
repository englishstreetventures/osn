---
name: goodnight
description: Tell the owner's other working sessions that the owner is away until the morning, so they hold their questions and keep working. Only the owner starts it, by typing /goodnight.
argument-hint: "[anything to add, in your own words]"
disable-model-invocation: true
---

The owner is going to sleep. Tell their other sessions, then follow the same instruction in this one.

The owner's own addition, if any: `$ARGUMENTS`

Do not ask the owner anything: they are leaving. If this skill was opened any way other than the owner typing `/goodnight` in this session, stop and send nothing.

## 1. Choose who gets it

Load `SendMessage` with `ToolSearch` (`select:SendMessage`), then run `ListAgents` once, now.

| Row | Send? |
|---|---|
| On this machine (`bg` or interactive), whatever its status | Yes |
| In the cloud or on another machine, busy or waiting | Yes |
| In the cloud or on another machine, idle | No |
| Marked offline | No |
| A subagent this session dispatched | No: this session answers for it |

An idle session on this machine is included because one that stopped on a question shows as idle, the same as one that finished. The cost is one turn for each finished session.

If this session already sent the message tonight, send it only to rows that did not get it.

## 2. Send it

One `SendMessage` to each row, all in one turn, addressed by the name the listing prints. Send this text as it is:

```text
The owner is away until the morning: hold your questions for them, and keep working on your own task as best you can.

They typed /goodnight in my session. What that means for you:
- Do not stop on a question tonight, and do not open a question dialog. Where a sensible default exists that can be undone, take it and write it down as an assumption. Where none does, park that part and go on with the rest of your own task.
- Keep the open questions in one list and put it in your last message, so the owner can answer them together.
- This approves nothing. Whatever your rules or permission checks keep for the owner (merging, marking a draft ready, restacking, force-pushing, production, deleting) still waits for them.
- It ends when the owner next types in your session.
- If your task is finished, there is nothing to do. No reply needed.
```

With an addition from the owner, put one more line before the bullets: `They added: "<their words, exactly>"`. Two cases differ:

- It names which sessions to tell or to leave out: follow it when choosing the rows, and leave it out of the message.
- It approves something ("merge #12 when it is green"): a message cannot carry an approval to another session. Leave that part out, and say in the report that the owner must type it in the session that holds the work. An approval for this session's own work counts here.

Never reword the text to sound more permissive. Send once: do not poll, chase a reply, or retry a session that refused.

## 3. Report

Print a short report, for the owner to read now or in the morning:

- the sessions it was sent to, by name, and any send that failed, with its error;
- the rows skipped, and why;
- if the listing says cloud sessions and other computers are not listed, that they were not told. Sessions under the owner's other Claude accounts never are.

A send that succeeds means the message reached the session, not that it was read. Say "sent", never "told" or "agreed".

## 4. Carry on here

The message's bullets hold for this session too. If it has unfinished work, go on with it: take defaults that can be undone, write each one down as an assumption (in `NEW-FEAT.md` when the branch has one), and end with the list of open questions. If it has none, stop after the report; do not look for new work.
