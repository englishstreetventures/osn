---
title: Code Comments
description: Which comments the code keeps under landmines-style/no-comments, the WARNING and DEFER lines, and the TSDoc tags allowed on exports
tags: [convention, comments, lint]
related:
  - "[[review-findings]]"
  - "[[contributing]]"
  - "[[testing-patterns]]"
  - "[[house-lint-rules]]"
last-reviewed: 2026-12-08
---

# Code Comments

Code carries its meaning in names, types and tests. The reason for a change goes
in the pull request, where it stays true to the commit it describes. A prose
comment in the code drifts from what it sits beside, so the code keeps none.

`landmines-style/no-comments` (from `@interfere/landmines`, set in
`oxlintrc.json`) runs at `error` over every TypeScript and JavaScript file the
linter reads, with `allow: ["WARNING", "DEFER"]` and no `publicApi`.

## What stays

| Kind | Shape | Why |
|---|---|---|
| Directive | `// oxlint-disable-next-line <rule>`, `// @ts-expect-error`, `/* @__PURE__ */`, `/// <reference …>`, a `#!` shebang | A tool reads it |
| Licence header | a block with `@license <id>` or `SPDX-License-Identifier:` on one of its lines | Required by the licence of ported code ([`cire/waves/src/distortion/DistortionWave.tsx`](../../cire/waves/src/distortion/DistortionWave.tsx)) |
| Footgun | one line, `// WARNING: <fact>` | A mistake someone will make again, which no name or type can stop |
| Deferral | one line, `// DEFER: <constraint> until englishstreetventures/osn#<n> lands.` | Work left undone on purpose, tied to the issue that does it |
| TSDoc | a `/** … */` block directly on an exported symbol, or on a member of one | It is the exported API's documentation, shown on hover |

Everything else goes: line comments, block comments, doc blocks on code no
other file imports, module docblocks, JSX `{/* … */}`.

`WARNING:` and `DEFER:` count only on a single `//` line with text after the
colon. A second line, or the same prefix in a block, reports.

## What to do instead

**1. Rename.** `MAX_MY_CONNECTIONS_FOR_FOF` needs no comment saying it caps
fan-out width.

**2. Put it in a type or a test.** A range, an invariant or an order that
matters is a test that fails when someone breaks it, or a type that cannot hold
the wrong value.

**3. Put it in the wiki,** when the reasoning belongs to a system and not a call
site. The wiki page names the files; the code names nothing.

**4. Put it in the pull request,** when it explains why this change is the way it
is.

**5. `// WARNING:`,** when none of those will stop the next person, and the
mistake is easy to make and costly:

```ts
// WARNING: D1 caps a compound select at 100 bind parameters; this list binds twice.
const MAX_MY_CONNECTIONS_FOR_FOF = 50;
```

## Deferrals

A deferral is an issue plus one `DEFER:` line where the code stands in for the
real fix:

```ts
// DEFER: bounded to 500 until englishstreetventures/osn#412 removes the per-request rebuild.
```

The issue holds the reasoning; the line tells the next reader that the bound is
not settled. A choice that is settled is not a deferral and takes no comment.
"For now", "until", "eventually", "ideally": those mark a deferral.

> [!warning]
> A security, performance or compliance finding lives in the private
> `englishstreetventures/osn-tracker` and must **not** be named from a file in this public
> repo: the link is the disclosure. A `DEFER:` line names only public
> `englishstreetventures/osn` issues. `house/no-tracker-ref-in-comment` reports a
> tracker reference, a review finding tag, a plan code or past-tense history in any
> comment that stays.

> [!warning]
> Never "fix" a tracker reference by dropping the repo name from it. The bare
> `#<n>` passes the linter and resolves to an unrelated public issue.

## One block per export

Only the **last** doc block in front of a declaration is attached to it.
`house/no-stacked-doc-block` reports a declaration with two or more, at `error`.

## TSDoc tags

The tag set on an exported symbol is closed, and it is four tags:

| Tag | For |
|---|---|
| `@see` | The wiki path or public issue carrying the fuller reasoning |
| `{@link Name}` | Naming another symbol in this repo, in place of a backticked identifier |
| `@deprecated` | What to use instead, named |
| `@param` | Only what the type cannot say: a unit, a range, a caller obligation |

`jsdoc/check-tag-names` runs at `error` and denies every tag it does not
recognise, which covers the TSDoc-only spellings (`@remarks`, `@defaultValue`,
`@typeParam`, `@inheritDoc`, `@packageDocumentation`, `@alpha`, `@beta`) and
anything invented. The classic-JSDoc spellings it accepts (`@example`,
`@throws`, `@since`, `@public`, `@override`) are out by convention, so a
reviewer catches them. `@internal` and `@private` take a block out of the
exported API, and the rule then reports it.

A scoped package name at the start of a doc line, such as
`@simplewebauthn/browser`, parses as a tag: backtick it.

`jsdoc/require-param` and `jsdoc/require-returns` stay off: they ask for a
restatement of the signature. The jsdoc rules that are on (`empty-tags`,
`require-param-description`, `require-returns-description`, `no-defaults`,
`implements-on-classes`, at `warn`) say a tag you write must carry content.
`jsdoc/require-yields` is off: it wants a tag on every `Effect.gen`.

## Test environments

A test file's environment comes from its name, not a pragma: see
[[testing-patterns#Test environments]].
