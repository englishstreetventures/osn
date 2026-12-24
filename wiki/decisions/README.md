---
title: "Decision records"
aliases:
  - decisions
tags:
  - decision
  - index
related:
  - "[[index]]"
  - "[[decisions/deferred-decisions]]"
  - "[[code-comments]]"
last-reviewed: 2026-12-25
---

# Decision records

One page per choice that was made between named alternatives, with the
reasoning that decided it. These are the arguments that used to sit at the top
of a source file: too long to read on the way past, and read again by every
future reader of that file whether or not they needed it.

A source file keeps a short comment saying what the code guarantees now, plus a
`@see wiki/decisions/<slug>.md` by repo path — a `[[wikilink]]` resolves in
Obsidian and nowhere else, and an editor cannot follow one.

## What belongs here

- A choice between **named alternatives** — the thing that shipped, and the
  things that did not.
- The **evidence that decided it**, with any measured figure carried over with
  its own marker (the command and the date, or the method, exactly as the source
  recorded it). Never a re-measurement invented to fill the gap.
- **What would make it worth revisiting** — the condition, not a promise.

## What does not

- **A current guarantee of one call site.** "This binds the id list once, so it
  stays under D1's 100-parameter cap" belongs in a test that fails past the cap,
  or a `// WARNING:` line when only a reader can be stopped
  ([[code-comments]]).
- **A deferral.** Work you are choosing not to do now is a GitHub issue, and the
  code carries one `// DEFER:` line. See **Deferrals** under Standing rules in
  `AGENTS.md`.
- **An open question.** Something not yet decided goes in [[decisions/deferred-decisions]],
  which has a "Revisit When" column for exactly that.
- **A changelog.** How the code got here is in `git log`. A page here states the
  decision as it stands, and its reasons.

## The pages

| Page | The decision |
|---|---|
| [[native-dialog-over-kobalte]] | `@shared/ui`'s `Modal` is the platform `<dialog>` + `showModal()`, not the `Dialog` the same package ships, Kobalte's when decided and UI SDK's now — neither fits the cire guest and marketing sites' bundle budgets, and the top layer removes a bug class |
| [[org-comember-fanout-batched-union]] | The org co-member fan-out uses batched `UNION ALL` arms with a per-organisation `ORDER BY … LIMIT`, not a global `LIMIT`, a window function or `json_each()` |
| [[post-rank-connection-recheck-over-d1-batch]] | A bounded re-check after ranking fixes the step-1/step-2 race, rather than a `db.batch()` that would depend on undocumented D1 isolation |
| [[d1-migration-cost-budget-calibration]] | `scripts/guard-d1-migration-cost.ts` prices a chain offline at 27 D1 rows per schema write — the top of a measured 22-27 band |
| [[rsvp-dwell-and-saved-announcement]] | The cire RSVP confirmed-state dwell is a budget spent from the click, with a 300ms floor sized by the "Saved" label; a live region at the page root says the save aloud once the sheet has closed |
| [[top-layer-over-z-index-stack]] | The cire guest site's stacking scale has no modal layer — what must clear a sheet enters the top layer after it, rather than carrying a bigger number |
| [[closing-band-width-bound-over-height-clip]] | The closing band's height follows the organiser's crop, and the height bound is enforced by constraining the box's width — never by a `max-height` clip |
| [[d1-session-first-primary]] | One D1 session per request, opened `first-primary` for the whole Worker, so read-your-writes never depends on which route was reached |
| [[one-account-with-personal-and-managed-profiles]] | One account per person; organisations become managed profiles that cross apps; personal profiles live in OSN too, with a main profile, and each app is enabled per profile; each app owns its follows and reports them to OSN (decided, not built) |
| [[coordination-store-on-durable-objects]] | osn-api's short-lived shared state lives on a SQLite-backed Durable Object, one object per key, not Upstash Redis; rotated-session records go to D1 and the per-user one-minute limiters to native Rate Limiting bindings |
| [[ui-sdk-pilot]] | cire/host's `ColorPicker` and `CommandPalette` run on UI SDK, not Kobalte; the owner decided on 2026-12-11 to move every Kobalte component to UI SDK, and the Kobalte baseline and the measurement with Kobalte gone |

## Writing one

Name the file for the decision, not the file it came out of:
`native-dialog-over-kobalte.md`, not `modal.md`. Keep the frontmatter every
wiki page carries (`title`, `tags` including `decision`, `related`,
`last-reviewed`), and link the page from the table above and from the
navigation table in [[index]].
