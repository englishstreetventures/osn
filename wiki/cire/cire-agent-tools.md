---
title: Cire agent tools
description: The organiser portal's three read-only WebMCP tools — what an agent in a host's own browser can ask for, what no result holds, when the tools are there, and how a refusal reads
tags: [systems, cire, organiser, webmcp, privacy]
related:
  - "[[cire]]"
  - "[[cire-development]]"
  - "[[cire-auth]]"
  - "[[cire-entitlements]]"
  - "[[cire-rsvp-table]]"
  - "[[cire-checklist-tasks]]"
  - "[[browser-tests]]"
  - "[[testing-patterns]]"
  - "[[data-map]]"
packages:
  - "@cire/host"
last-reviewed: 2026-12-24
---

# Cire agent tools

A host can run an AI agent in their own Chrome and ask it who has not replied.
While a wedding is open, the organiser portal offers that agent three tools
through WebMCP, the browser API a page registers tools with. Each reads
cire-api as the signed-in host and changes nothing.

[agent-tools.ts](../../cire/host/src/lib/agent-tools.ts) is the whole of it, and
the only module that names the API: `document.modelContext`, else
`navigator.modelContext`, its older name. `OrganiserApp.tsx` calls
`createAgentTools` once. A browser with neither registers nothing and runs the
portal unchanged. Chrome turns the API on for the portal's origin by trial token
([[cire-development#Chrome origin trials]]). The vendor portal and the guest
site register no tools.

> [!important] The tools do not limit an agent
> An agent in the host's browser can already read the rendered page, dietary
> answers, codes and all. The tools must not add to what it can reach, and
> that is all the rules below do. Never describe them as a protection.

## The three tools

| Tool | Reads | Result |
|---|---|---|
| `cire_list_guests` | `GET …/guests`, `GET …/events` | `wedding`, `households[]`: `familyName`, `invitationOff`, `guests[]` with `firstName`, `lastName` and `events`, by name, in the portal's order |
| `cire_list_replies` | `GET …/rsvps`, `GET …/households` | `wedding`, `events[]`: `name`, `invited`, `attending`, `declined`, `maybe`, `noResponse`, and `households[]` as above, each guest with a `status` of `attending`, `declined`, `maybe` or `no_response` |
| `cire_list_tasks` | `GET …/tasks` | `wedding`, `tasks[]`: `title`, `status`, `timeframe` (the checklist's label), `dueAt` |

Results are built field by field, so a field a route gains later reaches no
agent until someone adds it here. A string is copied only when it is a string, a
status only from its fixed list; anything else is `null`, never a guess.

**`wedding`** is the wedding's name, often the couple's names, read from the
portal's wedding list at the moment the tool answers. A rename while the wedding
is open leaves the tools registered and lets a running call finish. That call
answers with the new name, and so does each later one. An answer is withheld as
`wedding_closed` when the list no longer says that wedding is open.

**`invitationOff`** is `true` for a household whose invitation the hosts turned
off (`deactivatedAt` is a time), `false` for one they did not (it is `null`), and
`null` when neither can be told. `GET …/rsvps` does not say, so the replies tool
reads `GET …/households` beside it, which gives one row per household and names
no guest, and matches a row's `publicId` to a reply's `familyCode`, which are one
column, `families.public_id`. Both routes leave out the host's own household. One that
`GET …/households` does not hold gets `null`.

**Asking for fewer replies.** `cire_list_replies` lists each event's guests in
full, so its answer grows as guests times events. Two optional inputs cut it
down; with neither, the answer is whole.

| Input | Lists |
|---|---|
| `status`: `attending`, `declined`, `maybe` or `no_response` | Only the guests with that reply. A guest whose reply is `null` matches none |
| `event`: an event's name, spelled as the tool returns it | Only that event; two events with one name both come back |

Both routes are read whole and the lists are cut after, so every event returned
keeps its whole counts. An event stays when nobody in it is left; a household
with nobody left goes. A status or an event the tool does not know is refused,
never ignored, since ignoring it would hand back everything. So is an input
under any other name, on all three tools (`state` for `status`, or `event` on
the guest tool). Each schema says so with `additionalProperties: false`, and the
tool checks for itself, since Chromium 156 does not hold a call to the schema.

| Guests × events | Whole | `status: "no_response"` | One event | Both |
|---|---:|---:|---:|---:|
| 300 × 6 | 158,550 | 59,286 | 26,455 | 9,911 |
| 500 × 12 | 532,274 | 198,302 | 44,389 | 16,558 |
| 1,000 × 12 | 1,069,826 | 397,610 | 89,185 | 33,167 |

*Measured 2026-12-23 — characters of `JSON.stringify` of the tool's own answer in Vitest, over made-up rows: three guests a household, everyone invited to every event, a quarter with no reply, one household in ten turned off.*

**Never in a result:** a household code (`publicId`, `familyCode`), an email
address or its opt-out state, a dietary answer, a task's notes, the time an
invitation was turned off, or any database id. The module groups guests by
`familyId` and `familyCode`, so two households called Smith stay two, and
matches a household's mark on `publicId`; it holds all three only as keys and
drops them.

**What a result could mislead on, its description says.** A household whose
invitation the hosts turned off is still listed, with the mark, and an event's
counts include its guests, as the portal's own do. A guest taken off an event
after replying keeps the reply, so an event's replies can outnumber its
invited guests; `noResponse` is therefore the number of guests listed as
`no_response`, not the route's own count, which such a reply lowers.

Each description also says that names pass to the agent and to whoever runs it:
guests' names in the guest and reply tools, in the task tool any person a title
names, and in all three the wedding's name. Every tool sets `readOnlyHint`, and
`untrustedContentHint`, since guests and co-hosts typed the names and titles.

## When the tools are there

Only while a wedding is open to a role that opens the dashboard
(`surfacesFor(role).canOpenDashboard`): an owner, an editor or a viewer. A
helper's seat gets none, though an agent that helper runs can still read the page
they have open. They go when the wedding closes, when the role changes
(a role that still opens the dashboard gets them again) and at the click on
Sign out, before its request is sent.

Taking a tool out of the browser's registry does not stop a call already
running, so each call checks again just before it answers. One that outlived its
wedding, role or session stops its requests. It answers with the route's refusal
when the route refused it, and `wedding_closed` otherwise. Neither holds data.

Each tool takes a `weddingId` and accepts only the wedding open in that tab. Two
tabs can hold two weddings, and in Chromium 156 a tool an agent looked up for
one wedding runs whatever holds the same name now.

*Measured 2026-12-23 — Playwright 1.64.1's Chromium 156.0.8078.4 with `--enable-features=WebMCP`: a handle from `getTools()`, kept while its registration was aborted and the name registered again, ran the new registration under `executeTool()`; a call out at the abort still delivered its result.*

## Refusals

An agent never sees the message of an error a tool throws, so every refusal is a
value, and the tool never tries again. No refusal repeats what the agent sent,
and none names the wedding. A tool with two reads refuses the whole call when
either is refused. The one rejection is a call the agent cancels before its read
has finished: it rejects with the agent's own reason, whatever the read met.

| Result | Means |
|---|---|
| `{ status, error }` | The route refused: 401 `unauthorised`, 403 `forbidden`, 404 `wedding_not_found`, 402 `payment_required` with `tier` ([[cire-entitlements]]). `error` is `null` for any other word |
| `{ error: "wrong_wedding" }` | Another wedding's id, or none. Nothing was sent |
| `{ error: "unknown_input" }` | An input the tool does not have, beside the right `weddingId`. Nothing was sent |
| `{ error: "unknown_status" }` | `cire_list_replies` was given a `status` outside the four. Nothing was sent |
| `{ error: "unknown_event" }` | `cire_list_replies` was given an `event` that is not text (nothing was sent), or a name the wedding does not have (known only after the read, so the call counts towards the twelve) |
| `{ error: "wedding_closed" }` | The wedding closed, the role changed or the host signed out |
| `{ error: "too_many_calls" }` | Over 12 calls in a minute, the three tools together. Nothing was sent |
| `{ error: "read_failed" }` | The network failed, or the answer was not the shape expected |

*Measured 2026-12-23 — a tool whose `execute` throws, called through `executeTool()` in the same Chromium: the caller gets `UnknownError: Tool was executed but the invocation failed`, without the thrown message.*

A refusal has the same effects as one of the portal's own reads: a 401 ends the
session on screen, and a 403 reads the wedding list again, after which the tools
go with the seat.

The allowance leaves the host's own page room: `GET …/rsvps` answers one person
60 times a minute (`rsvpsReadLimiter`), the portal's own reads of the replies
included. A call counts once, however many routes it reads. The allowance is
counted per tab. A call the tool refuses before its read costs none of it.

## Tests

`cire/host/tests/lib/agent-tools.test.ts` holds each rule above, and
`tests/lib/agent-tools.wedding-and-off.test.ts` those for `wedding` and
`invitationOff`.
`tests/lib/agent-tools.contract.test.ts` checks the fixtures' field names, the
words the tools match and the shape of each answer against cire-api's own source,
so a renamed route field fails there instead of reaching an agent as `null`.
`tests/lib/agent-tools.household-code.contract.test.ts` checks that the replies
and the households take the code from one column. Both run as `test:repo`, which
reruns when one of those files changes
([[testing-patterns#Tests that read files outside their package]]).
`tests/components/OrganiserApp.webmcp.browser.test.tsx` runs the portal in a
Chromium with WebMCP on ([[browser-tests#How it is wired]]) and leaves every
call, each route's answer as it was sent and the result in
`.vitest/webmcp/results.json`. `OrganiserApp.pending-helper.webmcp.browser.test.tsx`
holds a helper's screen half loaded and checks that the tools are already gone.

A tool that writes needs its own issue first, one that decides how the host
confirms each change. englishstreetventures/osn#3029 sets that rule for apps a
host connects: Cire holds a change until the host accepts it.
