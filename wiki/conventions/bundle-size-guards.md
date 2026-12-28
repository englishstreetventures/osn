---
title: Guards with a threshold
description: The two rules any committed threshold obeys, and the guards that hold them — scripts/guard-bundle-size.sh, which warns when an Astro app's deployed bundle passes its budget and refuses a source map in its public output, scripts/guard-first-load.ts, which fails when a wedding invite downloads too much before it paints or can be used, the src/pages test-route check beside it, scripts/guard-d1-migration-cost.ts over what a from-zero D1 rebuild spends against the free-tier ceiling, and scripts/guard-lint-warnings.sh over how many warning-severity oxlint diagnostics the whole monorepo may carry
tags: [convention, build, astro, performance, ops, d1, lint]
related:
  - "[[cire-development]]"
  - "[[frontend-patterns]]"
  - "[[testing-patterns]]"
  - "[[review-findings]]"
  - "[[free-tier-limits]]"
  - "[[dev-environment]]"
last-reviewed: 2026-12-28
---

# Guards with a threshold

cire/invites' SSR Worker bundle once reached 470 KB gzip with nobody
noticing, from two mistakes: a whole animation library reachable from the
server module graph though nothing there ran it, and drift-guard tests routed
as live pages because they sat un-prefixed under `src/pages`. Both mistakes can
happen in any of the repo's six Astro apps, and both are checked on every one
of them.

Two separate scripts, because the two mistakes are different shapes.

Neither says what a visitor downloads. `scripts/guard-first-load.ts` does, page
by page, and a wedding invite over its limits fails CI: see
[[#`scripts/guard-first-load.ts` — what a page downloads first]].

Another guard on this page measures nothing to do with bundles. `scripts/guard-d1-migration-cost.ts`
gates what a from-zero D1 rebuild spends against a free-tier quota, and it is
here because it obeys the same two rules and was built from this page. The page
name still says bundles because the file has not moved.

Another, `scripts/guard-lint-warnings.sh` (englishstreetventures/osn#1008), gates how
many warning-severity `oxlint` diagnostics the whole monorepo may carry —
again nothing to do with bundles, again built from this page's two rules.

## Two rules for any guard with a threshold

These are not about bundles. They apply to any guard with a threshold in it —
a size budget, a query-count cap, a timing ceiling — and both were learned here
by getting them wrong first.

**The number lives in one committed file the guard reads.** Never as an
argument at each call site. `scripts/bundle-size-budgets.txt` is the worked
example, and what it replaced was the same threshold typed into six
`package.json` build scripts, one `ci.yml` step and eight deploy-job steps —
fifteen copies, and a re-baseline that missed one left a guard enforcing a
number nobody meant. One file also means the guard can refuse to run for a
package with no row, rather than passing silently.

**The headroom is smaller than the smallest mistake the guard exists to
catch**, measured against the current build rather than carried over from an
older one. A guard whose slack exceeds the mistake cannot fire, whatever it
prints. This one nearly shipped: the invites threshold budgeted 47657 bytes of
headroom, which was `motion`'s cost back when that build was _unminified_. In
the minified build the same library costs 21261 bytes, so a fresh dependency of
exactly the class the guard was written for would have landed under the line
and deployed. The fix was to re-measure against the build as it is now and set
the headroom to ~11.7 KB, roughly half the mistake.

_Unverified — the method is on record, the date is not: `motion`'s own client
chunk, gzipped from a clean build, written into this page 2026-09-07. No app
depends on `motion` now. Bundling `animate` alone, minified, gave a close
figure: 20362 bytes._

_Measured 2026-11-11 in cire/invites — `echo 'export { animate } from "motion";' | bunx --bun esbuild --bundle --minify --format=esm --platform=browser | gzip -nc | wc -c`_

Dropping it from the guest site took **17910 bytes gzip** off the event
sheet's client chunk (37593 to 19683), the code that samples the spring for
CSS included. The Worker the guard measures moved from 192575 to 192801
bytes: the SSR build had stubbed the library out already.

_Measured 2026-11-12 in cire/invites — `bun run build` on a7b0cff35 and on the branch that dropped `motion`, then `gzip -nc dist/client/_astro/EventSheet.*.js | wc -c`; the Worker figure is the guard's own `dist/server gzip total` line_

The corollary is a check, not a rule: **you have not verified a guard until you
have seen it fire.** Break the input and watch what it does: the non-zero exit,
for a guard that gates — the D1 migration-cost guard, the lint-warning ceiling,
the first-load guard's limits on an invite, and every refusal in the size guard
— or the `::warning::` line, for the size budget, which warns and never exits
non-zero. A guard that only ever passes is indistinguishable from one that
cannot fire.

## `scripts/guard-bundle-size.sh` — the size guard

```
scripts/guard-bundle-size.sh <package-dir>   # one app, e.g. from a build script
scripts/guard-bundle-size.sh --all           # every app, what ci.yml calls
```

**Going over a budget is a warning, not a failure.** The guard prints
`::warning::<app> <dir> gzip total <n> bytes exceeds the <budget> byte guard`
and exits 0, so the line shows in a local build's output and GitHub annotates
the CI or deploy run with it, but nothing goes red. Everything else it refuses
fails with a non-zero exit, which fails the `ci` gate on a pull request and
stops a deploy or release:

- **a source map where the app is served publicly**, in either form — a
  `*.map` file (any case), or a `.js`, `.mjs` or `.css` file carrying an inline
  `sourceMappingURL=data:` map. For a `static` app that is anywhere under
  `dist`, which its site Worker serves whole; for cire/invites it is `dist/client`, its
  Static Assets (maps under `dist/server` are uploaded for symbolication, never
  served). Either form publishes the app's unminified source. This runs before
  anything is measured, so no budget can hide it. A file is read through a
  symlink, since a link is served as what it points at, and one that cannot be
  read is refused;
- a measured directory that is missing, empty or holds a symlink;
- in `worker` mode, a Worker whose modules and source maps together gzip past
  Workers Free's 3 MiB (3,145,728 bytes) limit on a Worker's compressed size.
  Both uploads of cire-invites send the maps beside the modules (Wrangler's
  `upload_source_maps` on production, the cire stack's staged upload on dev),
  and no Cloudflare source says whether the limit counts them — Wrangler's own
  size report leaves them out — so the guard counts them, as each stack's K10
  test does for the bundled API Workers ([[free-tier-limits]]);
- `bun` missing in `worker` mode;
- a budgets file that is absent, empty or malformed, or has no row for the app.

A warning is acted on the way a failure would be: find what is newly reachable
from an import that runs in the build, or, if the growth is intended,
re-baseline the row as below.

_Checked 2026-10-20 — `bunx --bun astro build` in each of the five static apps
and `npx astro build` in cire/invites, then `scripts/guard-bundle-size.sh
--all`: no app's public output holds a `.map` file or an inline map, and the
guard passes all six. The same builds with `vite.build.sourcemap` set — to
`"inline"` and to `true` in musubi/landing, and to `"inline"` in cire/invites,
which puts maps in 30 of its client scripts — are each refused. Google
Fonts could not be fetched there, so font files were missing; the check reads
only scripts, stylesheets and `.map` names, so that does not change it._

Mode and threshold are not arguments — **`scripts/bundle-size-budgets.txt` is
the single source of truth**, and this page's table below is a mirror of it
for a human reading the wiki. If the two ever disagree, the `.txt` file is
right and this page is stale; re-read it rather than trusting the table below.
That split used to not exist: the threshold was a third command-line argument,
copied by hand into six `package.json` build scripts, one `ci.yml` step and
eight deploy-job steps — fifteen copies of the same number, silently
divergeable by missing one on a re-baseline. There is now exactly one place to
edit.

`<package-dir>` is `cd`'d into and also supplies the label the budgets file is
looked up by (the last two path segments of the _resolved_ directory — `.` and
`cire/host` both label themselves "cire/host", and both match the same row).
`--all` resolves every row against the repo root instead, since a row's
package-dir is a repo-relative path by definition. A `<package-dir>` with no
row in the budgets file is an error, not a skip — the guard refuses to run
silently-successfully for an app nobody added a budget for.

The full reasoning for the two modes, the exclusion vs. allowlist logic, and
the threshold arithmetic lives in the script's own comment — read that before
touching a threshold. In short:

- **`worker`** — cire/invites, the only `output: "server"` app. Measures
  `dist/server` file by file, since `no_bundle: true` ships each chunk as its
  own module. It counts every file except the adapter's top-level
  `wrangler.json` and real source maps, which is more than wrangler uploads
  (only files its module rules match), never less. A `*.map` is left out only
  when the chunk it is named after sits beside it and it parses as a source
  map (a JSON object with a numeric `version`, a `sources` array and a
  `mappings` string); any other file named `*.map` is measured, so a name
  alone cannot hide bytes. The real source maps are summed apart and printed
  on a line of their own (`<app> dist/server source maps: <n> bytes gzip
  across <m> files`), for the 3 MiB check above. That check runs through `bun`, which every caller
  already has. Both modes refuse a symlink in the directory they measure,
  since wrangler and Pages ship the file a link points at and `find -type f`
  would skip it. It separately refuses a source map under the sibling
  `dist/client`, which is served publicly as Static Assets: a `*.map` file or an
  inline `sourceMappingURL=data:` map. See [[cire-development]] for why
  cire/invites' bundle is shaped the way it is (sessions off, SSR-only
  minification, server-only source maps, why `zod` stays).
  It never sizes `dist/client`, the scripts a guest's browser downloads.
  Lazy-loading an island or splitting a client chunk leaves this number where
  it was, except for what the change also takes out of the server build, so a
  client-side saving is not room under this budget. What a guest downloads is
  the first-load guard's to measure.

  A row with a fourth field, the **per-frame limit**, has the Worker counted in
  parts. A frame is a `src/frames/<id>/` with a `Document.astro`; its chunks are
  the ones whose source map names files of that frame and of no other. Each
  frame is held to the per-frame limit, and the rest to the threshold plus 300 B
  a frame (`FRAME_SHARED_BYTES`), so a new frame edits no number. Over either is
  a warning. A frame with no chunk holding its own `Document.astro` is a failure:
  the build has folded it into shared code, so every request would run it. The
  3 MiB check still counts the whole upload, and a last line says how much of it
  is left.

- **`static`** — `cire/host`, `cire/landing`, `cire/vendor`, `musubi/landing`,
  `pulse/landing`. All five are `output: "static"`: no server code, no
  `dist/server`, no `dist/client` split — each deploys `dist` wholesale as static
  assets to its site Worker.
  Measures `dist/_astro/*.js` and `dist/_astro/*.css` **only** — an allowlist,
  not a directory sum, because `dist/_astro/fonts/` holds Google Fonts binaries
  fetched at build time (hashed names, moves whenever Google's metadata moves,
  not a repo change) and `dist` holds one HTML file per page (grows with
  ordinary content). Neither belongs in a guard whose job is catching a library
  that shouldn't have shipped. It separately refuses a source map anywhere
  under `dist`, in either form, because the static assets serve all of it.

> [!warning] Known blind spot: inline `<style>`/`<script>` in the HTML
> `build.inlineStylesheets: "auto"` is Astro's default and is unset in all
> five static apps, which writes some generated CSS/JS inline into each
> page's HTML instead of into `dist/_astro`. `static` mode's allowlist cannot
> see bytes that never land in the directory it reads. Measured on
> musubi/landing: 5 inline style blocks + 4 inline script blocks in
> `dist/index.html` alone, about 3116 bytes gzip-equivalent — real budget the
> guard cannot see. The first-load guard counts them, as the `inline` part of
> each page's figure; this script's total still leaves them out.
>
> _Unverified — no command on record. Written into this page 2026-09-07;
> recount the inline `<style>`/`<script>` blocks in
> `musubi/landing/dist/index.html` before acting on the 3116._

### Where it runs, and why twice

Every app's own `build` script chains the guard on with `&&` (`astro build &&
… guard-bundle-size.sh .`) — that is what runs it on a local build. It ALSO
runs as its own step in `ci.yml`'s `build-test` job (one `--all` step covering
every app), in `production-release.yml`'s `sites` job (one step per guarded app
it builds: `cire/invites`, `cire/host`, `cire/vendor`, `cire/landing` and
`musubi/landing`), and in the
stack jobs in `deploy.yml`, with one step per guarded app each builds: the cire
stack job for `cire/invites`, `cire/host`, `cire/vendor` and `cire/landing`, the
musubi stack job for `musubi/landing`, and the pulse stack job for
`pulse/landing`. `scripts/tests/deploy-workflows.test.ts` holds each stack job to
its list. That is not
redundant: a Turborepo cache replay of `build` replays its logged output
without executing the script, so the chained invocation never runs on a cache
hit — the explicit workflow step is what still checks the artifact that IS on
disk in that case. Both invocations matter; neither one alone covers both paths.

No workflow deploys `pulse/landing` to production; on dev, the pulse stack job
builds and guards it as above. `musubi/landing` ships to production through the
musubi stack, from the `sites` job's guarded build.

### Per-app thresholds — mirrors `scripts/bundle-size-budgets.txt`

**This table is documentation, not enforcement.** `scripts/bundle-size-budgets.txt`
is what every caller actually reads; this table exists so a human can see every
app's number without opening it. If they disagree, trust the `.txt` file and
fix this page.

Built once (2026-09-06 baseline), from a clean `bun run build` at the worktree
root with no `PUBLIC_*` vars set (CI's own build has none either; the deploy
jobs inline real URLs and sitekeys, and the headroom absorbs the difference).
Headroom is fixed at the same **~11.7 KB** cire/invites' own guard uses,
deliberately smaller than a motion-class dependency (21261 bytes gzip,
minified — see the script comment) so a mistake of that class always trips
the guard's warning regardless of how large or small the app's own baseline is:

| App            | Mode   |                               Measured |                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    Threshold |
| -------------- | ------ | -------------------------------------: | -----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------: |
| cire/invites   | worker | shared 239550 B; largest frame 14412 B |                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        shared 239150 B plus 300 B a frame; one frame 15900 B _(see [[#`cire/invites` is counted by frame]])_ |
| cire/host      | static |                               804572 B | 804572 B _(raised for Solid 2, the date picker, the UI SDK pilot, UI SDK beta.25, the tooltip layer and date picker on UI SDK, the checklist row's popovers on UI SDK, the rail and the RSVP key on UI SDK, then 147 B for a line under the seating chart's download and 52 B for the guest editor's address checks, then lowered for the menus on UI SDK and with Kobalte gone, then 73 B for `@shared/temporal/now`, then raised for chairs on the seating chart, the handle field's "@", the seating floor view, arranging the room, its review round, seating guests on the floor, the brand's marks, vendor availability, co-host mentions in task notes, printing and downloading the run sheet, quotes in the wedding's own currency, a gift's name offered from its link, the wedding month, What's next grouped by urgency, the schedule editor's rule for the nights the clocks change, editing a vendor or a task in its row, the late tasks at the top of the starter checklist, the details a couple sends with an enquiry, a budget line's vendor, an enquiry to a vendor being deleted, the agent tools, the Questions page with the form a host records a reply in, the import's preview, the Checklist by due date, text that follows the browser's own size, and the crop editor's text and the fit that follows its frame's size, then the Answers page, then 20 B for `SegmentedTabs`' scrolling strip, then setting a wedding up, then the portal filling the window, then My vendors by service, then the city on each event — see below, and the budgets file for what came between)_ |
| cire/vendor    | static |                               219454 B |                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              219454 B _(raised for Solid 2, then two shared fixes, then for the menus on UI SDK, then lowered with Kobalte gone, then raised for `@shared/temporal/now`, `@cire/ui`'s toggle Button, the brand's marks, vendor availability, quotes in the wedding's own currency, the sign-out request that outlives its page and the details a couple sends with an enquiry, then text that follows the browser's own size, then 74 B for the dense choice of `SegmentedTabs`, then 11 B for its scrolling strip — see below, and the budgets file for what came between)_ |
| cire/landing   | static |                                75500 B |                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        75500 B _(raised for Solid 2, the shared dialogs, `@cire/ui`'s toggle Button, the shared field and button classes, the brand's marks, `main`'s own changes since, the enquiry details' classes and text that follows the browser's own size — see below, and the budgets file for what came between)_ |
| musubi/landing | static |                                35328 B |                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              35328 B _(raised for Solid 2, then Tailwind 4.3.5 — see below)_ |
| pulse/landing  | static |                                38452 B |                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              38452 B _(raised for Solid 2, then Tailwind 4.3.5 — see below)_ |

_Measured 2026-09-06 — clean `bun run build` at the worktree root with no
`PUBLIC_*` vars set, then `scripts/guard-bundle-size.sh --all`, which prints
each app's gzip total. Each row now mirrors its `# measured` comment in
`scripts/bundle-size-budgets.txt`, which moves with the threshold. Most rows
were last raised on the Solid 2 branch, whose section below carries their
measurements; the comments over cire/host's and cire/invites' rows in that
file say what raised each.
That file is still the one the guard reads; this table only mirrors it._

The Solid 2 raises left no headroom: each threshold is its measured total,
except cire/invites', rounded up to the next 100 B. So the ~11.7 KB rule
above caps headroom rather than granting it, and the next intentional change
to any of these apps re-baselines.

`cire/landing` carries no animation or 3D library: its hero seal is CSS and
its motion is CSS transitions. Its threshold follows the build down whenever a
dependency leaves the package, so the headroom stays smaller than the mistake
the guard exists to catch rather than banking the gap.

_Measured 2026-10-29 — `bun run --cwd cire/landing build`, which ends with
`guard-bundle-size.sh .` printing `cire/landing dist/_astro gzip total: 40725
bytes across 6 files`._

### Every Astro app raised for Solid 2

Solid 2's client runtime is larger than Solid 1's: `@solidjs/signals`,
`@solidjs/web` and `solid-js` together, against Solid 1's `solid-js` alone.
Every Astro app loads it on its first page, so every budget rose
(englishstreetventures/osn#2713). The rule was to trim first and raise only
what no kept trim could take. Each threshold is the measured total with no
headroom, except cire/invites': Astro writes a random key into each Worker
build, which moved its total between 232864 and 232866 over six builds of one
tree, so its threshold is the total rounded up to the next 100 B.

| App                   | Main before |  Solid 2 |   Change | Where the bytes went                                                                                                                                   |
| --------------------- | ----------: | -------: | -------: | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| cire/invites (Worker) |    170533 B | 232864 B | +62331 B | Solid 2's server runtime (`@solidjs/web`, `solid-js`, `@solidjs/signals`, `seroval`) +37985 B; the new compiler's longer server output +22359 B        |
| cire/host             |    474812 B | 517240 B | +42428 B | client runtime about +34 KB; Kobalte 2.1 about +4.2 KB; the compiler's output about +5.4 KB; the icon swap from `lucide-solid` to `lucide` about −2 KB |
| cire/vendor           |    113198 B | 154800 B | +41602 B | client runtime about +34 KB; Kobalte 2.1 about +3.5 KB                                                                                                 |
| cire/landing          |     48227 B |  71719 B | +23492 B | client runtime, and the store the Astro Solid renderer's client loads for island props (`store/thin.js` alone about 7 KB)                              |
| musubi/landing        |     15387 B |  35325 B | +19938 B | the same                                                                                                                                               |
| pulse/landing         |     17057 B |  38448 B | +21391 B | the same, and `<For>`'s `map.js`                                                                                                                       |

_Measured 2026-12-09 (cire/invites, cire/landing) and 2026-12-10 (the rest) —
each app built on the Solid 2 tree and on `main` before it in a scratch
worktree, reading the total `scripts/guard-bundle-size.sh` prints. The splits
come from a build with source maps on: each source's share of its chunk's raw
bytes times the chunk's gzip size. cire/host's and cire/vendor's splits were
taken on 2026-12-09, against totals of +42317 B and +41164 B._

cire/host then rose 26 B more, to 517266 B, for the date picker's month
paging (PageUp and PageDown keep the focused day) and two handlers that
save the values they computed rather than read a signal back.

_Measured 2026-12-11 — `bun run --cwd cire/host build` twice, which ends with
`guard-bundle-size.sh .` printing `cire/host dist/_astro gzip total: 517266
bytes across 107 files`._

cire/vendor then rose 62 B, to 154862 B, for two fixes in shared code it
ships: `@shared/ui`'s menu, then on Kobalte 2.1, waited for its focus
hand-back before it let a closed panel go, and `@cire/ui`'s sign-in press
shows that it is connecting at once.

_Measured 2026-12-11 — `bun run --cwd cire/vendor build` twice, which ends with
`guard-bundle-size.sh .` printing `cire/vendor dist/_astro gzip total: 154862
bytes across 24 files`._

One trim was kept. In cire/invites, Astro's Solid renderer imports Solid's
server-component runtime (`@solidjs/web/frames` and
`@solidjs/web/server-functions`, with the `seroval` chunks they load) behind a
flag that is off here, and the bundler kept it: 47028 B the Worker never ran.
`stubSolidServerComponents` hands the renderer a module that throws in its
place, which the renderer catches (279892 B to 232864 B;
[[cire-development#Guest-site SSR bundle size]]).

Three trims were measured and not kept. Turning off the compiler's `hoistProps`
for the server build took 15555 B more off cire/invites. Swapping the
renderer's client island-props store for a plain object, through a Vite
plugin, took musubi/landing to 26162 B and pulse/landing to 29229 B, and
writing pulse/landing's `<For>` as `.map()` took it to 27290 B with the store
swap. The owner raised the budgets instead: the store swap forks upstream code
and turns off its restart path, and cire/landing's same store was raised.

cire/host did not come back under 477404 B: the UI SDK pilot raised it again
(next section).

### `cire/host` raised for the UI SDK pilot

The colour picker and the command palette run on UI SDK
(englishstreetventures/osn#2714, [[ui-sdk-pilot]]), while every other overlay
in the portal stays on Kobalte. UI SDK's shared popup code cannot share bytes
with Kobalte's, so it is new weight: it lands in lazy chunks that load with the
two parts, and the first load does not grow.

| Build                         |                            Total |       First load | Opening ⌘K the first time | Opening an event's drawer |
| ----------------------------- | -------------------------------: | ---------------: | ------------------------: | ------------------------: |
| `main` (`2dff8dfe7`), Kobalte |              517266 B, 107 files |         280722 B |                    4383 B |                   31747 B |
| the pilot, UI SDK             | **595587 B**, 110 files (+78321) | 279611 B (−1111) |                   64873 B |                   78763 B |

Of the +78321 B: UI SDK's shared chunks +59315 B (`popup` 43242 B,
`sheet-presentation` 13490 B, `pointer` 1396 B, `keyboard` 685 B,
`announce` 502 B), the two parts' own chunks +19762 B (`CommandPalette`
2644 to 20242 B, `ColorPicker` 13956 to 16120 B), the bundler's runtime
chunk 197 B, the stylesheet 293 B, and the rest of the graph −1246 B as
shared modules moved between chunks.

The colour trigger then took the house control look, and the total measured
595498 B (89 B less) in the same build; the budget line held that figure
until UI SDK beta.25 (below).

One trim was measured by reading the build and not kept. `sheet-presentation`
is a chunk UI SDK fetches only for a popup set to `presentation="sheet"` or
`"auto"`, which neither part sets, so no organiser downloads it. Stubbing it out
with a Vite plugin would take 13490 B off the total and nothing off any
download, and would fork upstream code, which the owner turned down for the
Solid 2 store swap above. Nothing else can go without forking UI SDK: the
popup chunk is the positioning, layer, focus and dismissal code both parts
use. The threshold is the measured total with no headroom.

_Measured 2026-12-11 — `rm -rf cire/host/dist && CLAUDECODE= bun run --cwd
cire/host build`, which ends with `guard-bundle-size.sh .`, on
`feat/cire-host-ui-sdk-pilot`; the `main` figures are the same build with
`ColorPicker.tsx`, `CommandPalette.tsx`, `EventsEditor.tsx`, `global.css` and
`astro.config.mjs` taken from `2dff8dfe7`. First load: gzip level 9, summed
over `OrganiserApp`'s chunk and every chunk it imports statically (76 chunks
before, 75 after). An opening: the chunk and its static imports that the first
load does not already hold._

### `cire/host` raised for UI SDK beta.25

Moving both UI SDK packages from `0.1.0-beta.24` to `0.1.0-beta.25`
(englishstreetventures/osn#2801) adds 6440 B: 6412 B of UI SDK's own code, and
28 B for the branch's own changes, a `container` on the colour picker's popover,
the palette's Escape moved into `onQueryChange`, and `wrap-anywhere` on the
palette's empty line. The `ColorPicker`, `CommandPalette` and stylesheet rows
below hold them.

| Chunk                                       |      beta.24 |      beta.25 |      Change |
| ------------------------------------------- | -----------: | -----------: | ----------: |
| `popup`                                     |      43242 B |      47556 B |     +4314 B |
| `CommandPalette`, which carries `Command`   |      20242 B |      21055 B |      +813 B |
| `keyboard`                                  |        685 B |       1351 B |      +666 B |
| `sheet-presentation`                        |      13490 B |      14116 B |      +626 B |
| `ColorPicker`                               |      16136 B |      16288 B |      +152 B |
| the stylesheet, mostly UI SDK's `layer.css` |      29117 B |      29259 B |      +142 B |
| `pointer`                                   |       1396 B |       1493 B |       +97 B |
| the bundler's runtime chunk                 |        197 B |         gone |      −197 B |
| the rest of the graph                       |              |              |      −173 B |
| **Total**                                   | **595498 B** | **601938 B** | **+6440 B** |

Nothing in cire/host's code could be trimmed, and stubbing
`sheet-presentation` stays turned down as above. The
owner approved the raise on 2026-12-11; the threshold is the measured total
with no headroom.

_Measured 2026-12-11 — `rm -rf cire/host/dist && CLAUDECODE= bun run --cwd
cire/host build` on `chore/cire-host-ui-sdk-beta-25` and on `9d55da1fd`, each
file in `dist/_astro` compared by `gzip -nc | wc -c`; the 6412 B is the same
build on the branch with `ColorPicker.tsx` and `CommandPalette.tsx` taken from
`bff332417`, which measures 601910 B._

### `cire/host` raised for the tooltip layer and date picker on UI SDK

`ActionTip`'s one tooltip panel and `DatePicker` move from Kobalte's `Popper`
and `Popover` to UI SDK's popover (englishstreetventures/osn#2802), while the
rail and the RSVP key keep Kobalte until the next pull request of the stack.
The total grows by 824 B. The first load grows by 49065 B, because the tooltip
layer mounts with the shell, so UI SDK's popup engine, until now loaded only
with the colour picker or ⌘K, loads with the page. The rail's move to UI SDK
brings the engine into the first load anyway, and Kobalte leaves it only when
`@shared/ui`'s `Tooltip` moves; nothing in the two components could be trimmed.

| Build                |                          Total |                   First load |
| -------------------- | -----------------------------: | ---------------------------: |
| `37210e288`, Kobalte |            601938 B, 109 files |          281445 B, 75 chunks |
| the branch, UI SDK   | **602762 B**, 110 files (+824) | 330510 B, 76 chunks (+49065) |

Of the +824 B, the bundler moved the UI SDK code the shell and the lazy pickers
now share into other chunks (a new `form` chunk of 1191 B; `src` +1722 B and
`popover-open` +1693 B; `ColorPicker` −1460 B, `event-guest-details` −1791 B,
`popup` −807 B), and the two components' own code and the tooltip's rules in the stylesheet (+73 B) are the rest. The threshold
is the measured total with no headroom, by the owner's rule for the move:
until its phase 5 ends, a budget line takes the measured total.

_Measured 2026-12-11 — `rm -rf cire/host/dist && CLAUDECODE= bun run --cwd
cire/host build`, which ends with `guard-bundle-size.sh .`, on
`refactor/cire-host-ui-sdk-tips-dates`, and the same build with
`ActionTip.tsx`, `DatePicker.tsx` and `global.css` taken from `37210e288`.
Chunks: each file in `dist/_astro` by Node's `gzipSync`, default level. First
load: the same gzip, summed over `OrganiserApp`'s chunk, Solid's renderer
chunk and every chunk they import statically._

### `cire/host` raised for the checklist row's popovers on UI SDK

A checklist row's time and people popovers move from Kobalte's `Popover` to UI
SDK's (englishstreetventures/osn#2802), while the rail and the RSVP key keep
Kobalte's until the next pull request of the stack. The total grows by 488 B.
The bundler regroups the popover code the two libraries now share across
chunks: Kobalte code the rail, the RSVP key and the menus share (its button
among it) splits into a chunk of its own, named after Kobalte's scroll lock
(3012 B), the chunk that carried it shrinks (−2387 B), `lib/popover-open`'s chunk (2117 B)
folds into the popover chunks (+3459 B between Kobalte's and UI SDK's), the
panels' focus outline for a contrast theme adds 63 B, and the rest is the
droplet's placement helper and its rules. Nothing in the two
components could be trimmed; the threshold is the measured total, by the
owner's rule for the move.

| Build                |                  Total (guard) |                 First load |
| -------------------- | -----------------------------: | -------------------------: |
| `735585f1f`, Kobalte |            602762 B, 110 files |        328412 B, 76 chunks |
| the branch, UI SDK   | **603250 B**, 111 files (+488) | 328808 B, 77 chunks (+396) |

_Measured 2026-12-11 and 2026-12-14 — `rm -rf cire/host/dist && CLAUDECODE= bun run --cwd
cire/host build`, which ends with `guard-bundle-size.sh .`, on
`refactor/cire-host-ui-sdk-task-popovers`, and the same build with
`RunTimeEditor.tsx`, `TaskHolders.tsx`, `popover-open.ts` and `global.css`
taken from `735585f1f` and `lib/droplet.ts` removed. Chunks and first load:
each `.js` and `.css` file in `dist/_astro` by Node's `gzipSync`, default
level; first load summed over `OrganiserApp`'s chunk, the renderer chunk and
every chunk they import statically, followed through the bare `import "./x"`
and `import … from "./x"` forms._

### `cire/host` raised for the rail and the RSVP key on UI SDK

The collapsed rail's tooltips, its locked-module card and the RSVP table's
reply key move from Kobalte's `Tooltip` and `Popover` to UI SDK's
(englishstreetventures/osn#2802), and `cire/host/package.json` no longer lists
`@kobalte/core`. This build still holds Kobalte's `Popover`, `Tooltip` and
menus, through `@shared/ui`'s overlays, so their bytes do not leave; they leave
with the menus and `Tabs` ([[#Every app with Kobalte gone]]). The total grows by 3106 B. By file, with the guard's
`gzip -n`: the portal's first chunk, which holds `ModuleSidebar` and
`RsvpView`, grows 2180 B: the two components' code on UI SDK's parts, with the
card's foot alignment and the tip's return on Escape, and UI SDK's tooltip,
which nothing in the build used before; the chunk beside the
module list grows 1542 B and the palette's chunk shrinks 1241 B, as the
bundler regroups the UI SDK helpers they share; the popup chunk grows 545 B;
`GuestsEditor`'s chunk grows 153 B and the popover chunk shrinks 139 B; the
other 105 files, the stylesheet among them, add 66 B between them. The
threshold is the measured total, by the owner's rule for the move.

| Build                |                   Total (guard) |                  First load |
| -------------------- | ------------------------------: | --------------------------: |
| `4364fb495`, Kobalte |             603250 B, 111 files |         328808 B, 77 chunks |
| the branch, UI SDK   | **606356 B**, 111 files (+3106) | 333405 B, 78 chunks (+4597) |

_Measured 2026-12-14 — `rm -rf cire/host/dist && CLAUDECODE= bun run --cwd
cire/host build`, which ends with `guard-bundle-size.sh .`, on `4364fb495` and
on `refactor/cire-host-ui-sdk-sidebar-rsvp`. Chunks and first load: each `.js`
and `.css` file in `dist/_astro` by Node's `gzipSync`, default level; first
load summed over `OrganiserApp`'s chunk, the renderer chunk and every chunk
they import statically, followed through the bare `import "./x"` and
`import … from "./x"` forms._

### `cire/host` lowered for `@shared/ui`'s Popover on UI SDK

`@shared/ui`'s `Popover` moves from Kobalte's popover to UI SDK's
(englishstreetventures/osn#2803), and with it the guest editor's cut-short
event names, the one `cire/host` caller. The total falls by 921 B. By file,
with the guard's `gzip -n`: the popover chunk shrinks 1086 B, since
`@shared/ui`'s other overlays keep only the parts they share with Kobalte's
popover, and the house wrapper's own code lands there; `GuestsEditor`'s chunk
shrinks 159 B, as `lib/popover-open` goes; the stylesheet grows 314 B for the
panel's corner, exit, focus-ring and word-wrap rules; `MenuSheet`'s chunk
grows 25 B and `OrganiserApp`'s shrinks 15 B. UI SDK's popup chunk is
unchanged and still loads with the shell. The threshold is the measured total,
by the owner's rule for the move.

| Build                |                  Total (guard) |             First load (JS) |
| -------------------- | -----------------------------: | --------------------------: |
| `905acefd8`, Kobalte |            606356 B, 111 files |         333405 B, 78 chunks |
| the branch, UI SDK   | **605435 B**, 111 files (−921) | 332302 B, 78 chunks (−1103) |

_Measured 2026-12-14 — `rm -rf cire/host/dist && CLAUDECODE= bun run --cwd
cire/host build`, which ends with `guard-bundle-size.sh .`, on `905acefd8` and
on `refactor/shared-ui-sdk-popover`. By file: `gzip -n` of each
`.js` and `.css` file in `dist/_astro`, matched across builds by name without
the hash. First load: Node's `gzipSync`, default level, summed over the `.js`
of `OrganiserApp`'s chunk, the renderer chunk and every chunk they import
statically._

### `cire/host` raised for six popovers on `@shared/ui`'s Popover

The date and colour pickers, the checklist row's assign and time popovers, the
rail's locked-module card and the RSVP table's reply key move from UI SDK's
raw popover onto `@shared/ui`'s `Popover` (englishstreetventures/osn#2803).
The total grows by 116 B. By file, with the guard's `gzip -n`: the wrapper's
code moves out of the popover chunk (−15248 B) into a chunk the bundler now
names after `windowed-rows` (+15356 B), since more of the first load imports
it; `ColorPicker`'s chunk grows 67 B and `DatePicker`'s 37 B for the wrapper's
props; `OrganiserApp`'s chunk shrinks 59 B and the tooltip chunk 60 B;
`GuestsEditor`'s grows 16 B; the other files, the stylesheet among them, add
7 B between them. UI SDK's popup chunk is unchanged. The threshold is the
measured total, by the owner's rule for the move.

| Build                    |                  Total (guard) |           First load (JS) |
| ------------------------ | -----------------------------: | ------------------------: |
| `bd4dcd3d2`, raw UI SDK  |            605435 B, 111 files |       332302 B, 78 chunks |
| the branch, `@shared/ui` | **605551 B**, 111 files (+116) | 332334 B, 78 chunks (+32) |

_Measured 2026-12-15 — `rm -rf cire/host/dist && CLAUDECODE= bun run --cwd
cire/host build`, which ends with `guard-bundle-size.sh .`, on `bd4dcd3d2` and
on `refactor/shared-ui-sdk-host-popovers`. By file: `gzip -n` of each `.js`
and `.css` file in `dist/_astro`, matched across builds by name without the
hash. First load: Node's `gzipSync`, default level, summed over the `.js` of
`OrganiserApp`'s chunk, the renderer chunk and every chunk they import
statically._

### `cire/host` lowered for `@shared/ui`'s Tooltip on UI SDK

The RSVP table's badges, the run sheet's "Event removed" flag and the top
bar's role chip leave Kobalte's tooltip for `@shared/ui`'s `Tooltip` on UI
SDK's popover (englishstreetventures/osn#2803), and `ActionTip`'s `TipNote`
becomes a keyboard stop the same way. The total falls by 1639 B. For the
`Tooltip` move alone it fell by 1953 B. By
file, with the guard's `gzip -n`: two chunks go (−18888 B) and two others grow
(+17672 B), the bundler regrouping the Kobalte code the other overlays still
share; the tooltip chunk shrinks 851 B; the stylesheet grows 200 B for the
label's focus ring and the panel's rules; the other files lose 86 B between
them. `TipNote` then adds 314 B: it takes the label's classes from
`@shared/ui`'s `tooltip-classes.ts`, a chunk of 232 B, and its own chunk grows
167 B, while the tooltip chunk loses 106 B and the rest gain 21 B. The first
load loses 1775 B and one chunk in all. The threshold is the measured total,
by the owner's rule for the move.

| Build                          |                   Total (guard) |             First load (JS) |
| ------------------------------ | ------------------------------: | --------------------------: |
| `b1018e48e`, Kobalte's tooltip |             605609 B, 111 files |         332334 B, 78 chunks |
| `Tooltip` on UI SDK's popover  |     603656 B, 109 files (−1953) | 330254 B, 76 chunks (−2080) |
| and `TipNote` a keyboard stop  | **603970 B**, 110 files (−1639) | 330559 B, 77 chunks (−1775) |

_Measured 2026-12-15 — `rm -rf cire/host/dist && CLAUDECODE= bun run --cwd
cire/host build`, which ends with `guard-bundle-size.sh .`, on
`refactor/shared-ui-sdk-tooltip` and again with `shared/ui/src/ui/tooltip.tsx`
and `cire/host/src/components/ActionTip.tsx` put back to `b1018e48e`'s, the
source files of the branch a build reads. The
base measured 605609 B here against the 605551 B the line held. By file:
`gzip -n` of each `.js` and `.css` file in `dist/_astro`, matched across
builds by name without the hash. First load: Node's `gzipSync`, default level,
summed over the `.js` of `OrganiserApp`'s chunk, the renderer chunk and every
chunk they import statically._

### `cire/host` raised for two popovers on the accent look

The guest editor's cut-short event name and an RSVP's dietary picker take
`variant="accent"` and set their text size and wrapping on a child. The total
grows by 24 B on the branch below the tooltip move, from 605551 B to 605575 B
across 111 files, and by 26 B on top of it, from 603970 B to 603996 B across
110 files. The threshold is the measured total.

_Measured 2026-12-15 — `rm -rf cire/host/dist && CLAUDECODE= bun run --cwd
cire/host build`, which ends with `guard-bundle-size.sh .`, on
`refactor/shared-ui-sdk-host-popovers`._

With `main`'s fix for Tab from the sheet's locked card
(englishstreetventures/osn#2849) merged in, the rail's card renders where it is
written and the sheet's into its row's `<li>`. The total grows by 7 B more, to
605582 B across 111 files, and the threshold is that total.

_Measured 2026-12-15 — `rm -rf cire/host/dist && CLAUDECODE= bun run --cwd
cire/host build`, which ends with `guard-bundle-size.sh .`, on
`refactor/shared-ui-sdk-host-popovers` with `main` at `3caca193a` merged in._

The fix reaches the tooltip move through the branch below, and raises it by the
same 7 B, from 603996 B to 604003 B across 110 files. The threshold is that
total.

_Measured 2026-12-15 — `rm -rf cire/host/dist && CLAUDECODE= bun run --cwd
cire/host build` twice, which ends with `guard-bundle-size.sh .`, on
`refactor/shared-ui-sdk-tooltip` with `refactor/shared-ui-sdk-host-popovers` at
`b28cf2be2` merged in._

A line under the seating chart's download says what the file holds
(englishstreetventures/osn#1404). The total grows by 147 B, to 604150 B across
110 files, and the threshold is that total.

_Measured 2026-12-15 — `bun run --cwd cire/host build`, which ends with
`guard-bundle-size.sh .`, on `feat/cire-rsvp-questions-meals` with `main` at
`731afb067` merged in._

The guest editor refuses an address with a stray dot and checks only an
address the organiser changed, and the import error names stray dots. The total
grows by 52 B, from 604150 B to 604202 B across 110 files, and the threshold is
that total.

_Measured 2026-12-16 — `rm -rf cire/host/dist && CLAUDECODE= bun run --cwd
cire/host build`, which ends with `guard-bundle-size.sh .`, on `main` at
`8048f869b` and on `feat/cire-guest-comms-pipeline` with that commit merged in._

The couple write what guests are asked on a Questions page, and a host records
a reply with its meal and answers. The total grows by 20084 B, from 603640 B to
623724 B across 113 files, and the threshold is that total. The page is lazy:
its chunk is 11394 B, and a visit that never opens it does not load it. The
form is not, because the RSVPs view that opens it loads with the portal, so the
first visit grows by 8514 B, from 329359 B in 74 files to 337873 B in 77.

_Measured 2026-12-16 — `rm -rf cire/host/dist && CLAUDECODE= bun run --cwd
cire/host build`, which ends with `guard-bundle-size.sh .`, on this branch with
`main` at `f9e4eaae1` merged in, and again with that commit's `cire/host/src`.
The first visit is `OrganiserApp` and every chunk it imports statically, each
counted with gzip level 6._

### `cire/invites` raised for guest email

The musubi link box asks whose account it is and shows the email notice before
it links, and the "Wedding emails" box tells whether an address is confirmed or
stopped. The Worker grows by 2445 B, from 232804 B to 235249 B across 39 files,
and the threshold is that total rounded up to the next 100 B. By file: the link
box +1799 B, a new chunk of the address rules the two boxes share (`@cire/guest-email`)
+545 B, and 101 B more spread over the rest.

_Measured 2026-12-16 — `rm -rf cire/invites/dist && CLAUDECODE= bun run --cwd
cire/invites build`, which ends with `guard-bundle-size.sh .`, on `main` at
`8048f869b` and on `feat/cire-guest-comms-pipeline` with that commit merged in;
chunk sizes are `gzip -nc <file> | wc -c` of each file in `dist/server`, matched
between builds by name without the hash._

### `cire/host` and `cire/vendor` set for the menus on UI SDK

Every menu leaves Kobalte's dropdown for UI SDK's menu
(englishstreetventures/osn#2805): `@shared/ui`'s `DropdownMenu`, and through
it `@cire/ui`'s message info in the enquiry thread. Until phase 5 ends each
threshold is its measured total, with no headroom, by the owner's rule for the
move.

`cire/host` falls by 23726 B: its menus move onto the UI SDK runtime it
already ships for its popovers, tooltips and dialog, and Kobalte's menu code
leaves.

`cire/vendor` grows by 35659 B, the first UI SDK code it takes. By file, with
the guard's `gzip -n`: the account menu and the message info load UI SDK's
menu in a `dropdown-menu` chunk of 54457 B, in place of Kobalte's
`menu-classes` chunk of 31445 B (+23012 B); UI SDK's sheet presentation adds a
chunk of 15245 B, which the menu imports only for `presentation="sheet"` or
`"auto"`, so the house menu, at `"popover"`, never loads it, though the guard
counts it; the other files lose 2598 B between them, the preload helper's
chunk 4464 B less and the enquiry thread's 1319 B more for the message info
that now loads with it. The base measured 155655 B here, 106 B over the
155549 B the line held.

| App         |   Base, `1af6360fe` |                       The branch |
| ----------- | ------------------: | -------------------------------: |
| cire/host   | 603618 B, 109 files | **579892 B**, 107 files (−23726) |
| cire/vendor |  155655 B, 24 files |  **191314 B**, 23 files (+35659) |

_Measured 2026-12-17 — `bun run --cwd cire/host build` and `bun run --cwd
cire/vendor build`, which end with `guard-bundle-size.sh .`, on
`refactor/shared-ui-sdk-dropdown-menu` at `7b1e3342b`. The bases were built at
`1af6360fe` in a separate worktree, where the guard printed
`cire/host dist/_astro gzip total: 603618 bytes across 109 files` and
`cire/vendor dist/_astro gzip total: 155655 bytes`. By file: `gzip -nc <file> |
wc -c` of each `.js` file in `dist/_astro`, matched across builds by name
without the hash._

### Every app with Kobalte gone

`@shared/ui`'s `Tabs` moves to UI SDK's tabs and `@kobalte/core` leaves the
last `package.json` (englishstreetventures/osn#2805), which ends the move off
Kobalte. Until phase 5 ends each threshold is its measured total, by the
owner's rule for the move.

Both cire portals fall, and all of it is CSS; neither draws tabs, so their
JavaScript does not move. `cire/host`'s `global.css` loses the rule that
cancelled a padding scroll lock, which only Kobalte's lock needed, and both
portals' stylesheets stop scanning `@shared/ui`'s `tabs.tsx` for classes, as
they already skip the orb. `cire/host`'s base, the menus' branch at
`ffc396394`, measured 579903 B: 11 B over the 579892 B line, for a change to
`@cire/ui`'s dietary presets that reached `main` after that line was set.
`cire/vendor` still counts UI SDK's sheet presentation chunk (15245 B), which
its menus, at `presentation="popover"`, never load.

| App         |                              Base |                   This branch |
| ----------- | --------------------------------: | ----------------------------: |
| cire/host   | 579903 B, 107 files (`ffc396394`) | **579865 B**, 107 files (−38) |
| cire/vendor |  191314 B, 23 files (`ffc396394`) |  **191295 B**, 23 files (−19) |

The whole phase, menus and tabs, by each app's JavaScript, from `main` before
it (`e35e5d99b`) to this branch:

| App           | `e35e5d99b` | This branch |   Change |
| ------------- | ----------: | ----------: | -------: |
| cire/host     |    573430 B |    549789 B | −23641 B |
| cire/vendor   |    135527 B |    171017 B | +35490 B |
| musubi/social |    340710 B |    327472 B | −13238 B |
| pulse/web     |    268053 B |    256823 B | −11230 B |
| tools/lab     |    993144 B |    947686 B | −45458 B |

Before phase 1, at `db4343ac0`, the same sums read cire/host 566381 B,
cire/vendor 135376 B, musubi/social 281065 B, pulse/web 202963 B and
tools/lab 896358 B. That span also holds a week of unrelated work, so the
table above, from the base of the menus' pull request, is the phase's own
effect.

`Tabs` alone, from `ffc396394`: pulse/web −5334 B (262157 B before) and
tools/lab −29937 B (977623 B before); the other three draw no tabs. cire/vendor
grows because its menus are the first UI SDK code it ships, the unused sheet
chunk among it. What `cire/host` ships for UI SDK against what it shipped for
Kobalte, by package, is in [[ui-sdk-pilot#With Kobalte gone]].

_Measured 2026-12-17 — `bun run --cwd <app> build` for each app on
`refactor/shared-ui-sdk-tabs-kobalte-out` at `401b1111d`, the cire portals
again at `2b0f7b4a1` after their `tabs.tsx` exclusion, which changes no
JavaScript, and at `e35e5d99b`, `ffc396394` and `db4343ac0` in a separate
worktree after `bun install --frozen-lockfile`.
The guard totals are what `guard-bundle-size.sh .` printed; each JavaScript
total is the sum of `gzip -nc <file> | wc -c` over every `.js` file under the
app's `dist`. At `e35e5d99b` the guard printed `cire/host dist/_astro gzip
total: 603630 bytes across 109 files` and `cire/vendor dist/_astro gzip
total: 155655 bytes across 24 files`._

### `cire/host` went **up** on a change that made the first load smaller

Worth recording, because it is the one way this guard's number can move in the
opposite direction to the thing anyone cares about. The guard sums gzip across
every file in `dist/_astro`, so **splitting a chunk cannot reduce it and usually
raises it**: each chunk is compressed on its own, losing the shared dictionary,
and carries its own boilerplate.

`englishstreetventures/osn#1026` made a locked module unreachable rather than merely
upsold, and took the vendors module's three panels out of the first load on the
same argument the registry was already split on. Measured both ways, clean, one
build at a time:

| Vendors panels       | `dist/_astro` gzip total | Files |
| -------------------- | -----------------------: | ----: |
| eager (before)       |                 222524 B |    39 |
| three chunks (after) |                 226917 B |    45 |

**+4393 B shipped, ~10.7 KB off the first load** — `VendorsView` 3676 B,
`DirectoryBrowseView` 4121 B and `EnquiriesView` 2961 B left `OrganiserApp`'s
chunk. Overview is the page every organiser lands on and most never open
vendors at all, so the trade is worth taking, but the guard cannot see it: it is
a total-bytes guard, and this was a first-load change.

_Measured 2026-09-14 — `rm -rf cire/host/dist && bun run --cwd cire/host build`
on `feat/locked-module-nav`, reading the total the guard itself prints; the
eager figure from the same build with the three `lazy()` calls replaced by
static imports._

Headroom stays ~11.7 KB, so the guard is no less sensitive than before. A later raise, for englishstreetventures/osn#1086, measured the portal at
**237946 B** on `main` — the `# measured` comment in the budgets file had fallen
behind at 231255 — and at **240953 B** with fifteen `lucide-solid` icons and
Overview's own SVG in the module and command-palette rows, **+3007 B** across
the same 50 files.

_Measured 2026-09-23 — `rm -rf cire/host/dist && bun run --cwd cire/host build`,
before and after, on `chore/module-icons`, reading the total the guard prints._

The plus-one controls (englishstreetventures/osn#1238) raised it again. By then the
portal had grown to **252496 B** against the 252653 B threshold, 157 B of
headroom, and the Households tab's switches, household buttons, removal dialog
and `plus-one-permission.ts` came to **256259 B**, **+3763 B**. Built on
Kobalte's switch the same change measured 257162 B, which is why `@shared/ui`'s
`Switch` is a native checkbox.

_Measured 2026-09-27 — `rm -rf cire/host/dist && bun run --cwd cire/host build`
on `feat/cire-plus-one-host-ui`, and the same build with `GuestTable.tsx` and
`ModuleShell.tsx` taken from its parent `feat/cire-plus-one-api`, reading the
total the guard prints._

Equal wedding owners and the wedding soft delete (englishstreetventures/osn#1304)
raised it again. `main` measured **265496 B** against the 267959 B threshold,
2463 B of headroom. The owner rows and step-down in the hosts panel, the
delete dialog in Settings and the "Recently deleted" list with Restore came to
**268459 B**, **+2963 B**, with no new dependency.

_Measured 2026-10-01 — `rm -rf cire/host/dist && bunx --bun astro build` in
`cire/host`, then `scripts/guard-bundle-size.sh .`, on
`claude/trusting-dijkstra-1eji1a` and on `origin/main`, reading the total the
guard prints._

The seating chart (englishstreetventures/osn#479) raised it again, on the same
trade as the vendors split. `main` measured **279974 B** across 54 files, 185 B
under the 280159 B threshold. With the Seating module, loaded on demand like the
registry, it came to **288927 B** across 61 files: **+8953 B**. Loading it
eagerly instead put `OrganiserApp`'s chunk at **79585 B** against **63737 B**
on demand: Seating is a Gold module, and its view, the sortable package's drop
zones and the menu it shares with other on-demand panels would otherwise land on
every organiser's first load, about 15.8 KB of it. The threshold moved to
measured + ~11.7 KB, **300627 B**. No dependency was added.

_Measured 2026-10-21 — `bun run --cwd cire/host build`, which ends with
`../../scripts/guard-bundle-size.sh .`, on `feat/cire-seating` rebased onto
`main` 0619a7dfd and on a clean checkout of 0619a7dfd. The chunk sizes are from
2026-10-20, on the branch before that rebase, with `ModuleShell`'s `lazy()` for
`SeatingView` replaced by a static import; `gzip -c <chunk> | wc -c`._

The run sheet (englishstreetventures/osn#1396) raised it again. `main` measured
**303580 B** across 61 files, already 2953 B over the 300627 B threshold. The
run sheet view, the run-time editor on each checklist row, their stores and the
schedule change's linked-task choice came to **319202 B** across 69 files:
**+15622 B**, no dependency added. The view loads on demand, like the seating
chart: eager, the total was 315844 B across 63 files and `OrganiserApp`'s chunk
86191 B; on demand the chunk is 75505 B and the view's own 4647 B. Most of the
chunk's drop moved into chunks the first load still fetches — what the view
shares with the checklist, such as the holders' faces and their tooltip — so
the first load fell by **1380 B** (173833 B to 172453 B, `OrganiserApp` and
every chunk it imports statically). The threshold moved to measured + ~11.7 KB,
**330902 B**.

_Measured 2026-10-21 — `rm -rf cire/host/dist && bunx --bun astro build` in
`cire/host`, then `scripts/guard-bundle-size.sh .`, on
`feat/cire-run-sheet-view` and on a checkout of `origin/main` da80019c; the
eager figures from the same build with `RunSheetView`'s two `lazy()` imports
replaced by static ones. Chunk sizes `gzip -nc <chunk> | wc -c`; the first load
sums that over `OrganiserApp`'s chunk and every chunk it imports statically.
fonts.google.com was refused in that session, so every build, `main`'s
included, carried no font files; the guard reads only `dist/_astro/*.js` and
`*.css`._

The Guests stuck stack and design pass (englishstreetventures/osn#1803) raised it
again. `main` measured **323615 B** across 69 files, still under the 330902 B
threshold but 4413 B past the 319202 B it was set from. The view bar every
module with sub-tabs draws, the stuck layers on the three Guests tabs, their
narrow layouts, the status marks, the event and reply chips, the icon-only
controls and their one tooltip panel, the household list's one "⋯" menu, the
editor's one popover and the RSVP reply key came to **337953 B** across 70
files: **+14338 B**, no dependency added. The eager graph reaches the same
Kobalte modules as `main` (dialog, menu, popover, popper, tooltip); the growth
is the views' own code, about thirty `lucide-solid` icons and the stylesheet.
The views stay eager, as on `main`, so the first load grew with them:
`OrganiserApp`'s chunk 76927 B to **85990 B**, the first load 153896 B to
**165420 B**. The threshold moved to measured + ~11.7 KB, **349653 B**.

_Measured 2026-10-28 — `rm -rf cire/host/dist && bun run --cwd cire/host build`
on `feat/cire-host-guests-sticky-stack` rebased onto `origin/main` 5f42aafa1 and
on a fresh checkout of 5f42aafa1, reading the total the guard prints. Chunk and first-load sizes are
gzip level 9 with no timestamp, summed over `OrganiserApp`'s chunk and every
chunk it imports statically; the Kobalte modules read from the `use…Context`
names in that set of files._

### `cire/vendor` re-baselined for the corner roles and the checkbox rule

The portal's shape work (corner roles, the checkbox and radio base rule, and the
`transition-ui-colors` utility; englishstreetventures/osn#1821) took the bundle
from **77305 B**, the figure the row held, to **81803 B** across the same 10
files, past the 81644 B threshold. Part of that gap grew on `main` before this
work and the `# measured` comment had not moved with it. The threshold moved to
measured + 4339 B, **86142 B**. The headroom stays at vendor's ~4.3 KB rather
than the ~11.7 KB default: it is well under the 21261 B cost of a motion-class
library, so one such mistake still trips the warning, and a raise never loosens
it. No dependency was added.

_Measured 2026-11-05 — `rm -rf cire/vendor/dist && CLAUDECODE= bun run --cwd
cire/vendor build` on `feat/cire-soft-shapes` at `f480df718`, rebased onto
`origin/main` `7d2ad85d1`, reading the total the guard prints; a second clean
build printed the same._

### `cire/host` and `cire/vendor` re-baselined for the shared menus and glass strips

Every portal menu became the shared `DropdownMenu` on its accent look, and every
segmented control `@cire/ui`'s glass `SegmentedTabs`, in place of five
hand-built menus and five hand-built strips (englishstreetventures/osn#1844,
englishstreetventures/osn#1845). The owner chose to move both rows rather than
cut elsewhere (2026-11-04). No dependency is added: the shared menu's chunk
holds Kobalte's menu, already shipped for the household menu, and the
wrapper's rows and accent classes.

| App         |                     Row held |               Measured |             Threshold |
| ----------- | ---------------------------: | ---------------------: | --------------------: |
| cire/host   | 349653 B (# measured 337953) | **358408 B**, 83 files | **370108 B** (+11700) |
| cire/vendor |   86142 B (# measured 81803) |  **88664 B**, 10 files |   **93003 B** (+4339) |

Vendor keeps its ~4.3 KB headroom, host the ~11.7 KB default. The host figure
includes `main`'s own host code since the branch's first measurement (353457
B): the rebase onto `origin/main` `7d2ad85d1` brought it under this build, and
the row it holds, `main`'s, was not re-measured with it.

_Measured 2026-11-05 — `rm -rf cire/<app>/dist && CLAUDECODE= bun run --cwd
cire/<app> build`, each app alone, reading the total the guard prints, on
`feat/cire-nav` at `acdfa44e5`, rebased onto `origin/main` `7d2ad85d1`._

### `cire/host` and `cire/vendor` re-baselined for the shared enquiry thread

Both portals render one enquiry thread and use the theme, haptics and auto-size
helpers from `@cire/ui` (englishstreetventures/osn#1850). The thread brings segment
times, tap-to-reveal, keyboard movement and an info menu in place of two
hand-rolled lists. No dependency is added.

| App         |                     Row held |               Measured |             Threshold |
| ----------- | ---------------------------: | ---------------------: | --------------------: |
| cire/host   | 370108 B (# measured 358408) | **366482 B**, 86 files | **378182 B** (+11700) |
| cire/vendor |   93003 B (# measured 88664) |  **99379 B**, 15 files |  **103718 B** (+4339) |

The host thread sits in the lazy `EnquiriesView` chunk, so the host's first load
does not grow. The vendor portal loads `VendorEnquiryThread` with `lazy()` and
warms the chunk when the enquiries view shows. That split costs total bytes: the
same source built with the thread eager measures **96822 B** across 14 files,
so splitting adds **2557 B**, as a new shared chunk (`preload-helper`, 4566 B)
holds what the island and the thread both use, and separate files compress less
well than one. It takes about 3.6 KB off the bytes that block the island's first
frame: `VendorApp` 19405 B plus `message-time` 834 B eager, against `VendorApp`
12085 B plus the shared chunk 4566 B lazy. The guard counts every chunk, eager
or lazy, so a split never lowers its total. Vendor keeps its ~4.3 KB headroom.

_Measured 2026-11-05 — `rm -rf cire/<app>/dist && CLAUDECODE= bun run --cwd
cire/<app> build`, each app alone, then `bash scripts/guard-bundle-size.sh
cire/<app>`, on `feat/cire-guest` at `2305bcb13`, rebased onto `origin/main`
`7d2ad85d1`. The eager vendor figure is the same build with `VendorApp.tsx`
from the commit before `66e039e35`, the one that loads the thread with `lazy()`.
Chunk sizes are `gzip -9 -n` per file._

### `cire/host` re-baselined for the disclosure that grows open

`Disclosure` grows its box open instead of jumping, and the module panel's
`createAutoSize` frame follows that growth instead of animating each frame of
it (englishstreetventures/osn#2071). The cost is the opening's class strings,
their CSS rules and the frame's check for a growing `<details>`. No dependency
is added.

| Build           |                      Measured |                   Threshold |
| --------------- | ----------------------------: | --------------------------: |
| `main`          |        **377874 B**, 89 files | 378182 B, 308 B of headroom |
| with the growth | **378318 B**, 89 files (+444) |       **390018 B** (+11700) |

_Measured 2026-11-11 — `bun run --cwd cire/host build`, which ends with
`../../scripts/guard-bundle-size.sh .`, on `feat/cire-disclosure-grows` at
`57302a7cd`; the `main` figure is the same build with
`cire/ui/src/disclosure.tsx` and `cire/ui/src/lib/auto-size.ts` taken from
`origin/main`, which leaves every source the build reads as it is at
`b0971b3a6`._

### `cire/host` re-baselined for the dropped row that settles

`@shared/sortable` eases a dropped list row into its slot and keeps the row's
lifted look until it lands (englishstreetventures/osn#2176). The cost is the
provider's settle and its settling-row state. No dependency is added. The owner
chose to raise the row with this change rather than after the other motion work
(2026-11-11).

| Build           |                      Measured |                   Threshold |
| --------------- | ----------------------------: | --------------------------: |
| `main`          |        **377989 B**, 89 files | 378182 B, 193 B of headroom |
| with the settle | **378475 B**, 89 files (+486) |       **390175 B** (+11700) |

_Measured 2026-11-11 — `rm -rf cire/host/dist && CLAUDECODE= bun run --cwd
cire/host build`, which ends with `../../scripts/guard-bundle-size.sh .`, on
`feat/shared-sortable-settle` at `0af4b5734`, twice; the `main` figure is the
same build with `shared/sortable/src` taken from `origin/main` `65aad70ad`,
which leaves every source the build reads as it is there._

### `cire/host` re-baselined for the household list drawn near the screen

The household list draws only the households near the screen
(englishstreetventures/osn#2602, [[frontend-patterns]] §A long list drawn near
the screen keeps rows by key, and moves the page itself), through
`@tanstack/solid-virtual` 3.13.55 and the `@tanstack/virtual-core` 3.19.13 it
pins. Nothing loads them apart: `GuestTable` imports the list, `ModuleShell`
imports `GuestTable`, and `OrganiserApp`, the portal's one island, imports
`ModuleShell`. So the two land in `OrganiserApp`'s own chunk, and every
organiser downloads them before the Overview paints, whether or not they open
Guests: the first load grows by 13388 B, nearly all of the total's growth, and
the file count stays at 100.

They stay eager by choice. The change exists to make Guests open fast, and a
chunk of their own would put a fetch in front of the first Guests open;
`ModuleShell` keeps its read views eager on the same trade, a rail click that
pauses being worse than the bytes. `main` had already passed the old 441831 B
line by 3248 B before this change. The threshold is the branch's total plus the
usual 11700 B.

| Build                               |                         Measured |                                 First load |                  Threshold |
| ----------------------------------- | -------------------------------: | -----------------------------------------: | -------------------------: |
| `main`                              |          **445079 B**, 100 files |          223476 B (`OrganiserApp` 95803 B) | 441831 B, passed by 3248 B |
| with the list drawn near the screen | **458618 B**, 100 files (+13539) | 236864 B (+13388; `OrganiserApp` 109191 B) |      **470318 B** (+11700) |

_Measured 2026-12-01 — `rm -rf cire/host/dist && bun run --cwd cire/host build`,
which ends with `../../scripts/guard-bundle-size.sh .`, on `fix/cire-guests-speed`
at `480baef8f`; the `main` figure is `bunx --bun astro build` and then the guard
in the same checkout with `GuestTable.tsx` and `EditWorkspace.tsx` taken from
`d35acec0b`, the branch's base, which import nothing else the branch changed.
Both builds fetched their fonts (`check-astro-fonts` passed). The library's
chunk is the one `grep -l shouldAdjustScrollPositionOnItemSizeChange
cire/host/dist/_astro/*.js` names. First load: gzip level 9 with no timestamp,
summed over `OrganiserApp`'s chunk and every chunk it imports statically (72
chunks in both builds)._

Rebased onto `main` at `6d172b21f`, after the phone menu's bottom sheet and the invite
builder's preview waves had raised the line to 461664 B, the branch measured
**465704 B** across 103 files. The threshold is that plus 11700 B: **477404 B**.

_Measured 2026-12-01 — `rm -rf cire/host/dist && bun run --cwd cire/host build`,
then `scripts/guard-bundle-size.sh cire/host`, on `fix/cire-guests-speed` rebased onto `6d172b21f`._

### `cire/host` re-baselined for the invite builder's preview waves

Below its wide breakpoint the invite builder opens its preview with a wave,
with one of two waves (englishstreetventures/osn#2415): Gilded, ours, and Distortion, a vendored
library ([[component-library]] §cire's waves). Both are dynamic imports fetched
only when the narrow preview is wanted, so the first load grows by about
0.5 KB; the static guard counts every chunk in `dist/_astro`, lazy ones
included, so the total grows by the waves themselves. The owner approved the
raise.

| Build          |                        Measured |    Threshold |
| -------------- | ------------------------------: | -----------: |
| `main`         |          **393268 B**, 95 files |     405514 B |
| with the waves | **429585 B**, 98 files (+36317) | **441831 B** |

The three new files are the Distortion chunk (26851 B, its vendored core with
the Solid wrapper), the Gilded chunk (7338 B) and `@shared/color` split into a
chunk of its own (1677 B) now that the Gilded chunk shares it; the existing
files grew by 451 B. The Gilded wave's View Transition rules are inlined into
the page's HTML, which this guard does not count.

Both builds ran where `fonts.google.com` could not be reached, so neither
carries `@font-face` rules and `check-astro-fonts` refused both. `main`'s own
recorded figure is 393814 B, 546 B more than the same tree built here: the
threshold is the branch's 429585 B plus that 546 B, 430131 B, plus the usual
11700 B.

_Measured 2026-11-18 — `rm -rf cire/host/dist && CLAUDECODE= bun run --cwd
cire/host build` (its `astro build` completes; the font guard then stops it),
then `../../scripts/guard-bundle-size.sh .` in `cire/host`, on
`claude/cire-shader-effects-pts4w5` at `d8e9a85a`; the `main` figure is
`bunx --bun astro build` then the same guard in a worktree of `d6185d29a`, the
branch's merge base, in the same container. Chunk figures are `gzip -nc` per
file from the branch build._

### `cire/host` re-baselined for the phone menu's shared sheet

The host's phone module menu is `@shared/ui`'s `Dialog` with
`presentation="bottom"` (englishstreetventures/osn#2584), which brings the
shared sheet's drag and spring. `MenuSheet` is a dynamic import rendered only
while the phone's bottom bar is, and only once the bar's probe has reported,
so a phone fetches it as the bar mounts and a desk never does
(`cire-checklist-starter` checks both); the static guard counts every chunk in `dist/_astro`, lazy
ones included, so the total grows by it. `main` was already over its 441831 B
guard before this change. The raise waits on the owner's ready on the stack.

| Build                 |                        Measured |    Threshold |
| --------------------- | ------------------------------: | -----------: |
| `main`                |                    **442869 B** |     441831 B |
| with the shared sheet | **449964 B**, 103 files (+7095) | **461664 B** |

The new file is the `MenuSheet` chunk, 5611 B, the shared dialog and its
drag, which a desk never fetches. The stylesheet every page loads grows by
1186 B, the shared dialog's classes: the host's Tailwind scan now reads
`dialog.tsx`, which it skipped while no page drew a `Dialog` (28468 B against
27282 B with the old `@source not` line back). The rest, about 0.3 KB, is the
first load's own script (`Stat`, the lazy wrapper, the probe and the plain More
button).

_Measured 2026-11-27 — `bun run --cwd cire/host build`, which ends with
`guard-bundle-size.sh .`, on `feat/cire-host-figures-sheet`; the `main` figure
is the same build in a worktree of `b33ca9f3b`, the branch's merge base, on
the same machine. The chunk figure is `gzip -nc` on `MenuSheet.*.js`; the
stylesheet figures are `gzip -nc` summed over `dist/_astro/*.css`, the second
from `bunx --bun astro build` with `@source not "…/shared/ui/src/ui/dialog.tsx";`
restored in `global.css`._

### `cire/host` re-baselined for Remove my Cire data

A host can remove their Cire data from the account menu
(englishstreetventures/osn#2385). The cost is the removal screen, a `lazy()`
chunk of 5,695 B fetched only when the screen opens, and the menu item, the done
page, the code handling and the calls the portal loads at once. No dependency is
added. Splitting the screen out made the first load 1,870 B smaller than with
the screen in the main chunk, and added four files to the total.

| Build            |                       Measured |                    Threshold |
| ---------------- | -----------------------------: | ---------------------------: |
| `main`           |         **385199 B**, 91 files | 390175 B, 4976 B of headroom |
| with the removal | **393814 B**, 95 files (+8615) |        **405514 B** (+11700) |

_Measured 2026-11-18 — `rm -rf cire/host/dist && CLAUDECODE= bun run --cwd
cire/host build`, which ends with `../../scripts/guard-bundle-size.sh .`, on
`feat/cire-remove-my-data` at `78053b3dd`; the `main` figure is the guard's line
in CI's Build & Test job on `db8c42810`, the branch's base, run 43994079271. The
chunk figures are `gzip -9` per file from the same build, and the first-load
comparison is the same build at `f1782495d`, before the split._

### `cire/host` raised for chairs on the seating chart

The seating chart gives each seated guest a chair (englishstreetventures/osn#2906):
each row and the print sheet show "Seat N", a guest's menu offers "Give a
seat", saving a lower capacity names the guests it would send back and asks
first, and a guest moved to a table shows a chair before the answer. The total
grows by 1191 B, from 580158 B on `main` at `a7bf19ac6`, after its 73 B for
`@shared/temporal/now`, to 581349 B across 107 files, and the threshold is
that total.

_Measured 2026-12-18 — `rm -rf cire/host/dist && CLAUDECODE= bun run --cwd
cire/host build`, then `scripts/guard-bundle-size.sh cire/host`, at `a7bf19ac6`
in a separate worktree after `bun install --frozen-lockfile`, and on
`feat/cire-seating-floor-view` with that commit merged in._

### `cire/host` raised for the seating floor's review round

The review round on arranging the seating room (englishstreetventures/osn#2906)
adds bulk table add and undo, the daily arranging limit's words, a gate on the
device rather than the floor's width, `@shared/ui`'s menu rows and `Fieldset`s
in the Arrange bar and inspector, and a hatch per flagged item. The Arrange
controller leaves the List chunk for a lazy chunk of its own (12175 B raw), so
`SeatingView`'s chunk shrinks from 41317 B to 33683 B raw. The total grows by
2444 B, from 611466 B to 613910 B across 119 files, and the threshold is that
total.

_Measured 2026-12-21 — `CLAUDECODE= bun run --cwd cire/host build`, then
`scripts/guard-bundle-size.sh cire/host`, on `feat/cire-seating-floor-view-3`
at `b8f5eacb0`; the chunk sizes from `ls -la cire/host/dist/_astro` before and
after._

### `cire/host` raised for seating guests on the floor

Seating guests on the floor (englishstreetventures/osn#2906) makes each chair
of the selected table a button with its own menu or bottom sheet, adds picking
a guest or a household with a preview, "fits" tags and Suggested tables, the
aside offer, Not seated grouped by household with `@cire/ui`'s toggle Button,
the seats batch, and a deleted table put back by Undo. List's writes now go
through the Arrange controller, so its chunk loads for every editor in either
view. The controller's chunk grows from 12175 B to 20299 B raw, `SeatingView`'s
from 33683 B to 45103 B, and the seating rules take a chunk of their own
(`seating-seats`, 23432 B). The total grows by 13648 B over the threshold above,
to 627558 B across 122 files, and the threshold is that total.

_Measured 2026-12-21 — `CLAUDECODE= bun run --cwd cire/host build`, then
`scripts/guard-bundle-size.sh cire/host`, on `feat/cire-seating-floor-view-4`
at `c2a475aa5`; the chunk sizes from `ls -la cire/host/dist/_astro`._

### `cire/host` raised for printing the run sheet

Print and "Download run sheet CSV" above the run sheet's day
(englishstreetventures/osn#1398) add the page they print, its print rules in the
portal's stylesheet and one more kind of CSV button. No dependency comes with
them. The total grows by 3135 B over the threshold above, from 639208 B to
642343 B across 125 files, and the threshold is that total.

_Measured 2026-12-22 — `bun run --cwd cire/host build`, which ends with the
guard's own gzip total line, on `feat/cire-run-sheet-print-export`; the base is
the total the threshold held on its parent branch._

### `cire/host` and `cire/vendor` raised for quotes in the wedding's currency

Vendor quotes read and printed in the wedding's own currency
(englishstreetventures/osn#1269) add 803 B to `cire/host`: the settings check
before a quoted vendor is added, the notices for a currency or a list that did
not load, and the shared empty list. `cire/vendor` grows by 645 B: its money
module, the answer to a changed currency, and the note for a member who cannot
reply. No dependency comes with either, and each threshold is the measured
total: 669135 B across 136 files and 218822 B across 28.

_Measured 2026-12-23 — `bun run --cwd cire/host build` and
`bun run --cwd cire/vendor build`, which end with the guard's own gzip total
line, on `fix/vendor-quote-currency`; the base is the total each threshold
held._

### `cire/host` raised for a gift's name offered from its link

Offering the linked page's title as a gift's name
(englishstreetventures/osn#3023) adds 859 B to `cire/host`: the name field that
shows the title, and the record of links it shares with the picture field. No
dependency comes with it, and the threshold is the measured total: 669994 B
across 136 files.

_Measured 2026-12-23 — `rm -rf cire/host/dist && CLAUDECODE= bun run --cwd
cire/host build`, which ends with the guard's own gzip total line, on
`feat/gift-name-from-link`; the base is the total the threshold held._

### `cire/host` raised for editing a vendor or a task in its row

Editing a vendor's details or a task's title and due date in its row, and
undoing a vendor's delete (englishstreetventures/osn#3020,
englishstreetventures/osn#1590), add 4862 B to `cire/host`: the edit form and
its fields, the check on a quote before it is sent, the queue that sends a
row's writes in turn, and what a delete does at sign-out. No dependency comes
with it. The base measured 672434 B, 65 B over its threshold, and the new
threshold is the measured total: 677296 B across 133 files.

The sign-out request in `@shared/rp-auth` now outlives a page that closes,
which adds 7 B to `cire/vendor` and 10 B to the code every frame shares in
`cire/invites`' Worker, whose threshold holds it. `cire/vendor`, and
`cire/landing`, which the branch adds nothing to, were already over their
thresholds from changes on `main`, so each is set to its measured total:

| App                           | Threshold before |     Base |   Branch | Threshold |
| ----------------------------- | ---------------: | -------: | -------: | --------: |
| cire/vendor                   |         218822 B | 218830 B | 218837 B |  218837 B |
| cire/invites (Worker, shared) |         238528 B | 238116 B | 238126 B |  238528 B |
| cire/landing                  |          75032 B |  75284 B |  75284 B |   75284 B |

_Measured 2026-12-23 — `rm -rf cire/<app>/dist && CLAUDECODE= bun run --cwd
cire/<app> build`, which ends with the guard's own gzip total line, on
`feat/vendor-and-task-edit` and on `main`: at `058f8b223` for `cire/host`, and
at `82ddd9cba` for the other three, which measure the same on the branch since._

### `cire/host` raised for the starter checklist's late tasks

Showing a couple first the starter tasks whose date has passed
(englishstreetventures/osn#3022) adds 242 B to `cire/host`: the group and its
words, the split of the ticked tasks into dated and undated, and the check that
each undated one landed. No dependency comes with it. The base measured
677528 B, 232 B over its threshold from `main`'s own changes, and the new
threshold is the measured total: 677770 B across 133 files.

_Measured 2026-12-24 — `rm -rf cire/host/dist && CLAUDECODE= bun run --cwd
cire/host build`, which ends with the guard's own gzip total line, on
`feat/late-starter-tasks` and with `main`'s `cire/host/src` at `600d497ba`._

### The details a couple sends with an enquiry

The event dates, area and guest number a couple can send a vendor
(englishstreetventures/osn#3024) add 4141 B to `cire/host`: the dialog's fields
and preview, the module that words them, and the answers a refused send gets.
`cire/vendor` grows by 1139 B for the box, the inbox line and the same module.
`cire/landing` grows by 80 B and draws none of it: it carries the new box's
classes, since its stylesheet scans `@cire/ui`. No dependency comes with it. The
server's check for a place is in the same module and in neither portal's build.
Each of the three bases measured its threshold exactly, and each new threshold is
the measured total: 681911 B, 219976 B and 75364 B. `cire/invites` stays inside
its thresholds, at 238637 B shared and 14375 B for the largest frame.

_Measured 2026-12-24 — `rm -rf cire/<app>/dist && CLAUDECODE= bun run --cwd
cire/<app> build`, then `scripts/guard-bundle-size.sh cire/<app>`, on
`feat/enquiry-shared-details` and on `main` at `152100791`._

### A budget line's vendor

Linking a budget line to a vendor from either side (englishstreetventures/osn#1401)
adds 10194 B to `cire/host`: the vendor row's budget lines and panel, the Budget's
vendor picker, the question an enquiry asks before a second line, the checklist
tasks a booking offers, and the queue that sends a line's writes in turn. No
dependency comes with it. The base measured its threshold exactly, and the new
threshold is the measured total: 692105 B across 137 files. `cire/vendor` and
`cire/landing` measure what they did, and `cire/invites` stays inside its
thresholds, at 238613 B shared.

_Measured 2026-12-24 — `rm -rf cire/<app>/dist && CLAUDECODE= bun run --cwd
cire/<app> build`, which ends with the guard's own total line, on
`feat/vendor-budget-link` and on `main` at `c2b3ae56d`._

### An enquiry to a vendor being deleted

An enquiry, or an add from Browse, to a vendor being deleted
([[cire-vendors]]) adds 673 B to `cire/host`: the wait for that delete, what the
composer says and offers after it, and the second reads of the vendor and
enquiry lists. No dependency comes with it. The new threshold is the measured
total: 692778 B across 137 files.

_Measured 2026-12-24 — `rm -rf cire/host/dist && CLAUDECODE= bun run --cwd
cire/host build`, which ends with the guard's own total line, on
`fix/cire-vendor-enquiry-lists` at `abf294826`. The increase is against the
threshold before it; `main` was not built again._

### The couple's questions, and the form a host records a reply in

The Questions page and the reply form with its meal and answers
([[cire-rsvp-questions]]) add 20356 B to `cire/host`, from 694487 B to 714843 B
across 142 files. The page is lazy: its chunk is 11662 B, and a visit that never
opens it does not load it. The form loads with the portal, because the RSVPs
view opens it. No dependency comes with them, and the threshold is the measured
total.

_Measured 2026-12-24 — `CLAUDECODE= bun run --cwd cire/host build`, which ends
with the guard's own total line, on `feat/cire-host-rsvp-questions-record` and
on `main` at `3b1a78505`; the chunk with `gzip -6`._

The skeletons drawn in every module (englishstreetventures/osn#3123), with the
hollow question the reply form waits with, add 2709 B more, to 717552 B across
145 files. The two were measured together.

_Measured 2026-12-24 — `turbo build --filter=@cire/host`, which ends with the
guard's own total line, on `90a9ef22f`._

With the agent tools ([[cire-agent-tools]]) merged in, the total is 720092 B across
145 files.

_Measured 2026-12-24 — `turbo build --filter=@cire/host --force`, on the merge of
`main` at `4eea6abd7` with the Guests editor's scroll hold._

### The Answers page

The page that shows what guests answered ([[cire-rsvp-questions#The page that shows them]])
raises `cire/host` by 13684 B, from 736095 B to 749779 B across 153 files. The
page is lazy, at 9884 B, and a visit that never opens it does not load it. The
rest is its request and sections, the Download menu, and the reply form, now a
chunk of its own because two pages open it. No dependency comes with it.

_Measured 2026-12-25 — `bun run build` in `cire/host`, which ends with the
guard's own total line, on `feat/cire-host-rsvp-answers` over `main` at
`88090778b`; the chunk with `gzip -6`. The increase is against the threshold
before it; `main` was not built again._

### The Budget's payments and details beside the list

The Budget page's three figures and their bar, the payments due, and the side
column that holds an open item's details add 6408 B, to 726484 B across 147
files. `main` alone measures 720076 B across 146.

_Measured 2026-12-24 — `bun run --cwd cire/host build`, which ends with the
guard's own total line, on the merge of `main` at `30b19ddb0` into
`feat/cire-host-budget-payments-beside-list`, and on that commit alone._

### `cire/host` raised for the import's preview

The confirmation of the events and households a sheet deletes, the line that
says which tick is missing, the diff counts as lines in a narrow box and the
message for a sheet with no rows ([[cire-guest-event-editor]]) add 867 B to
`cire/host`. No dependency changes. The base measures 583 B over the threshold
before this one on the same machine, so the threshold, the measured total,
rises by 1450 B: `cire/host dist/_astro gzip total: 727934 bytes across 147
files`, from 727067.

_Measured 2026-12-25 — `rm -rf cire/host/dist && bun run --cwd cire/host build`,
which ends with the guard's own total line, on the merge of `main` at
`95e55b450` into `fix/cire-import-export-checks`, and on the same tree with
`main`'s `cire/host/src`, bun 1.5.0, Node 24, macOS._

### `cire/host` raised for the city on each event

The search field for an event's city ([[cire-guest-event-editor#The city field]],
englishstreetventures/osn#2473) adds 5877 B to `cire/host`, from 798695 B on `main`
to 804572 B across 59 files. No dependency comes with it. The files of towns are in
`dist/cities`, which this guard does not count. Where it sits, by chunk:

| Chunk                                                                                | Loaded with                           | `main`   | With the city |
| ------------------------------------------------------------------------------------ | ------------------------------------- | -------- | ------------- |
| `EventsEditor`                                                                       | the events editor                     | 9267 B   | 13838 B       |
| `names`: the shared `Combobox` and the country names, which were in `CurrencySelect` | the events editor, Settings and setup | none     | 5233 B        |
| `CurrencySelect`                                                                     | Settings and setup                    | 10313 B  | 5723 B        |
| `ImportPanel`                                                                        | the import                            | 10397 B  | 10634 B       |
| `import-errors`                                                                      | the import                            | 2540 B   | 2734 B        |
| `portal`                                                                             | every signed-in page                  | 308042 B | 308195 B      |

The rest are under 70 B each. The first load, `portal`, takes `countryName` alone, from
`@cire/places/country-name`: an import from the package's index would bring the
currency table with it.

_Measured 2026-12-28 — `rm -rf cire/host/dist && CLAUDECODE= bun run --cwd cire/host
build`, which ends with the guard's own total line, on `feat/cire-event-city`; the same
build of `main` at `ca065292e`; each chunk by `gzip -9`._

### Setting a wedding up

Setup and the wave that ends it ([[cire-organiser#Setup]],
englishstreetventures/osn#1306) add 34581 B to `cire/host`, from 751625 B on `main`
to 786206 B across 58 files, with what the portal always loads joined into two files
(below). Nearly all of setup's own code is in chunks a visit loads only when it needs
them:

| Chunk                      |    Size | Loads                                                                                                       |
| -------------------------- | ------: | ----------------------------------------------------------------------------------------------------------- |
| `Setup.js` and `Setup.css` | 46993 B | On setup, or ahead of it ([[cire-organiser#Setup]])                                                         |
| `CurrencySelect`           | 10323 B | With setup, and with an owner's Settings › Profile: the country and currency lists and the fields over them |
| `gilded`                   |  6637 B | On setup's last pages, and with the invite preview                                                          |
| `shader-parts`             |  1998 B | With `gilded` or `cloth`: what the two share                                                                |
| `cloth`                    |  2737 B | On setup's last pages only                                                                                  |

What setup adds to a returning host's first load is the part that decides when it
opens, the link back into it, the answers a payment comes back with, and Settings'
two place fields as text. It holds none of the scene, the country lists or the wave.
No dependency comes with it.

**What the portal always loads is two files.** `portalChunks`
(`cire/host/src/lib/portal-chunk.ts`) puts in `both` what the sign-in page loads too,
and in `portal` the rest, so gzip works over whole files instead of over a hundred
small ones. The first load of `/` is 397153 B, against 405251 B on `main`, and of
`/login/` 92142 B. In return, a change to any module in `portal` makes a returning
host fetch all of it again. `both` is filled first: with one group, the sign-in page
would load the whole portal.

_Measured 2026-12-26 — `rm -rf cire/host/dist && CLAUDECODE= bun run --cwd cire/host
build`, then `bun scripts/guard-first-load.ts --all`, on `feat/cire-main-setup` with
`main` at `271a8332c` merged in, and on `271a8332c` alone._

**A lazy chunk's stylesheet is blocking unless the build says otherwise.** Astro links
every stylesheet a `client:only` island can reach, lazy imports included, into the
page's `<head>`. `lazySheets` in `cire/host/astro.config.mjs`
(`cire/host/src/lib/lazy-sheets.ts`) takes the named ones out, and Vite's own
preload loads each with its chunk. A new lazy view that imports a stylesheet of its
own needs its name in that list.

`cire/vendor` and `cire/landing` scan `@cire/ui`, so the `Combobox`'s classes reach
their stylesheets, though neither draws it: 189 B and 273 B.

_Measured 2026-12-26 — `rm -rf <app>/dist && CLAUDECODE= bun run --cwd <app>
build`, which ends with the guard's own total line, then `bun
scripts/guard-first-load.ts --all`, on `feat/cire-main-setup` and on `main` at
`271a8332c`; each chunk with `gzip -9`._

### `@cire/ui`'s toggle Button in the other cire apps

The same branch adds a `toggle` variant to `@cire/ui`'s Button. Its classes ride
in the Button every cire app imports, so each grows a little: cire/vendor by
145 B, cire/landing by 140 B and cire/invites' Worker by 61 B. Each app was
already over its threshold on the branch's base, from changes on `main` and
earlier in the stack, so each threshold is the branch's measured total:
192118 B, 74047 B, and for cire/invites 245976 B rounded up to 246000 B.

_Measured 2026-12-21 — `bun run --cwd <app> build` on
`feat/cire-seating-floor-view-4` at `c2a475aa5`, then again with
`cire/ui/src/button.tsx` as at `74feba183`, the branch's base; each figure is
the guard's own gzip total line._

### What's next grouped by urgency

The overview's What's next card splits its rows into three headed groups
(englishstreetventures/osn#3005), and cire/host grows by 376 B. No
dependency was added. With `main` at `beb594c46` the branch measures 672331 B.

_Measured 2026-12-22 — `bun run --cwd cire/host build` on the branch, 658918 B, and
on its base, `main` at `c9feaecbb`, 658542 B; the total again on 2026-12-23._

### Text that follows the browser's own size

Every cire page takes its root size from the browser, and under 20rem of window
the layouts and `@cire/ui`'s Button, Card and SegmentedTabs carry classes of their own
([[component-library]]). The classes are the whole growth; no dependency was
added. Each threshold is the branch's measured total; `cire/invites`' shared limit
is its total less 300 B a frame, plus 500 B.

| App                  | Base     | Branch   | Change  |
| -------------------- | -------- | -------- | ------- |
| cire/host            | 731872 B | 735527 B | +3655 B |
| cire/invites, shared | 239330 B | 239550 B | +220 B  |
| cire/vendor          | 218409 B | 219027 B | +618 B  |
| cire/landing         | 74514 B  | 75156 B  | +642 B  |

_Measured 2026-12-25 — `rm -rf cire/<app>/dist && bun run --cwd cire/<app>
build`, which ends with the guard's own gzip total line, on
`fix/cire-text-size` and on `main`: at `dad60aa1b` for cire/invites, at
`5d624f40c` for the other three._

### The brand's marks in the cire apps

Both portals' top bars draw the monogram and the lettering from outlined SVGs
(`cire/ui/src/brand/`), which ride in the bar's code: cire/host grows by 3935 B
to 640142 B and cire/vendor by 3537 B to 197641 B. The upgrade dialog's price,
in the working face with tabular numerals, adds 9 B to cire/host, to 640151 B. The boot bar holds a second
copy in the HTML, which the guard does not measure. An external file would save
one copy and leave the boot bar blank until it loaded. cire/landing draws them in
its HTML alone and grows by 78 B of styles, to 75016 B. Its base was already
891 B over the threshold: `main` measured 74755 B just before
englishstreetventures/osn#2961 merged that line, and 74922 B with it. No
dependency was added.

cire/invites' Worker does not move. Its total depends on where the checkout sits,
because Astro writes each page's and island's absolute source path into
`dist/server`: the branch and its base both measure 246487 B at one path, and the
branch 246282 B at a shorter one. Compare two commits at the same path, and give
both the same `ASTRO_KEY`, since each build otherwise makes its own key and moves
the total by a byte or two.

_Measured 2026-12-22 — `bun run --cwd <app> build` on `feat/cire-monogram` and on
its base, `80a92ef66`, and cire/landing also at `03403dbea` and its parent; each
figure is the guard's own gzip total line._

### `cire/invites` re-baselined after the zod override

The zod security override (englishstreetventures/osn#1744) grew the guest Worker
from **176733 B** to **190660 B**, past the 188433 B threshold. The threshold
moved to measured + 10240 B, **200900 B**, about 10 KB of headroom, by owner
decision on englishstreetventures/osn#1765. That headroom is below the 21261 B
cost of a motion-class library, so one such mistake still trips the warning.

_Measured 2026-10-26 — `rm -rf cire/invites/dist && bun run --cwd cire/invites
build` on `origin/main` at `9eeced131`, then
`scripts/guard-bundle-size.sh cire/invites`._

### `cire/invites` went up for the RSVP form's questions

The couple's questions and the meal choice on the RSVP form
([[cire-rsvp-questions#The form on the invite]]) take the guest Worker from
**235318 B** to **244444 B**, **+9126 B**. No dependency was added; the bytes
are the feature's own code:

| Chunk                                                                                                             |  Change |
| ----------------------------------------------------------------------------------------------------------------- | ------: |
| `EventSheet`: the form, its controls, the action bar that says why a save was refused, and the shared radio group | +4982 B |
| `rsvp-answers`: what the form shows, covers and sends                                                             | +2556 B |
| `PlusOnePrompt`, and the chunks every page shares                                                                 | +1588 B |

`rsvp-answers` is a chunk of its own because only the event sheet and the
plus-one prompt import it, both of them lazy. `claim-session.ts`, which every
invite page loads first, hands the questions on unread for that reason: reading
them there put the whole module, 2951 B gzip, in the first load of every visit.
The threshold is the measured total rounded up to the next 100 B.

_Measured 2026-12-16 — `rm -rf cire/invites/dist && CLAUDECODE= bun run --cwd
cire/invites build` three times on `feat/cire-invites-rsvp-questions-meals`
(244444 B, then 244443 B twice), and once with `cire/invites/src` and
`cire/ui/src` taken from `c0fac26aa`, reading the total the guard prints; each
chunk by `gzip -nc` over `dist/server`._

### `cire/invites` went up for the link-preview tags

The Open Graph and Twitter tags on the invitation and gift pages
([[cire-invite-builder]]) take the guest Worker from **244745 B** to
**245214 B**, **+469 B**: `linkPreviewTags` and the head markup in both design
packs and the gift page. The preview's fallback image is a static file in
`public/`, which the asset layer serves, so it adds nothing to the Worker. No
dependency was added. The threshold is the measured total rounded up to the
next 100 B.

_Measured 2026-12-17 — `bun run --cwd cire/invites build` on `main` at
`56fa4a6d3` (244745 B) and on `feat/cire-invite-link-preview` (245211 B, then
245214 B, then 245214 B), reading the total the guard prints._

### `cire/invites` went up for the household member step

The household member step (englishstreetventures/osn#1325) — "Who are you?" in the
claim panel, the member-bound account-link box, "Answered by" in the RSVP
sheet, and `household-member.ts` — took the guest Worker from **174402 B** on
`main`'s source to **176733 B**, **+2331 B** across the same 38 files, past the
175000 B threshold, which had 598 B of headroom left. The threshold moved to
measured + ~11.7 KB, **188433 B**. No dependency was added; the bytes are the
feature's own code.

_Measured 2026-10-01 — `rm -rf cire/invites/dist && bun run --cwd cire/invites
build` on `feat/cire-household-member`, and the same build with
`cire/invites/src` and `shared/rp-auth/src` taken from `origin/main`, reading
the total the guard prints._

The threshold is in `scripts/`, which `.github/CODEOWNERS` puts under a human owner
— a raise like this one is reviewed rather than waved through, which is the
right place for the judgement about whether the trade was worth it.

**Re-baselining** after an intentional change: build (clean, alone — two builds
running at once in one checkout interleave their chunks and the guard then
reads a number that is not real), read the printed total, and edit **only**
`scripts/bundle-size-budgets.txt`'s row for that app, to that total plus
~11.7 KB. Nothing else names a threshold — not the app's `package.json`, not
`ci.yml`, `deploy.yml` or `production-release.yml` — so there is nowhere else to update. Mirror the new
number into the table above so this page stays honest.

### `cire/vendor` re-baselined for the toast's drawn marks

The toast's tone marks became inline SVG, each cut with a mask of its own, and
the stylesheet gained the mark's slot, the spinner on the SVG and a
forced-colours rule (englishstreetventures/osn#2644). That adds **763 B** to the
vendor build: `main` measured **103433 B**, 285 B under the 103718 B threshold,
and the branch **104196 B**, across the same 16 files. No dependency is added.
Vendor keeps its ~4.3 KB headroom: the threshold moves to **108535 B** (+4339).

_Measured 2026-12-01 — `bun run --cwd cire/vendor build` on
`feat/toast-svg-marks` at `aafe95b5d`, reading the total the guard prints;
`main`'s figure is the same build with `shared/toast/src/Toast.tsx`,
`shared/toast/src/toast.css` and `cire/vendor/src/styles/global.css` taken
from `origin/main` `1857fe59e`._

### `cire/vendor` re-baselined for an organisation's billing view

An organisation in the vendor portal gains a billing view beside its listing
(englishstreetventures/osn#1176). The view is a lazy chunk of its own, **4032 B**;
the first-load graph gains the organisation view, the billing read both views
share and the billing store, about **4.0 KB** net, part of it as a shared chunk
Rollup now splits out of `VendorApp`'s. The base measured **104782 B** across 16
files, 586 B over the row's `# measured` figure from growth on the base branch,
and the branch **113198 B** across 18. No dependency is added. Vendor keeps its
~4.3 KB headroom: the threshold moves to **117537 B** (+4339).

_Measured 2026-12-08 — `rm -rf cire/vendor/dist && CLAUDECODE= bun run --cwd
cire/vendor build` on `feat/cire-vendor-billing-screen` at `1c37f227e`, reading
the total the guard prints; the base figure is the same build with
`cire/vendor/src` taken from `623e1a812`; chunk sizes are `gzip -9` of each
file in `dist/_astro`._

### `cire/invites` went up for the invite's first paint

Each design pack's critical CSS is a string in its Worker code, written into
the HTML of every invite. Two packs hold about 21.7 KB of CSS each, and the
Worker total grows from 246359 to 260969 bytes. No guest downloads the Worker;
what a guest does download is the next section's.

_Measured 2026-12-22 — `bun run --cwd cire/invites build` on main at 8c158cfbc
and on the branch, in one worktree: the guard's own `dist/server gzip total`
line_

### `cire/invites` is counted by frame

The Worker loads a frame's code when a page asks for it, each frame in chunks of
its own, and the row holds the shared code and one frame apart. One line over
the whole Worker would have to rise with every new frame, and could not then
tell a frame from a library that slipped in.

| Part                       |      Gzip |
| -------------------------- | --------: |
| shared by every frame      |  239550 B |
| atelier                    |   14412 B |
| gala                       |   13926 B |
| classic                    |   13744 B |
| the whole Worker, 51 files |  281632 B |
| its source maps            | 1102327 B |

The shared line is that reading, less 300 B a frame, plus 500 B; the frame line
is the largest frame on 2026-12-23, 14465 B, plus 10%, rounded down to 100 B. A copy of classic added as
a fourth frame put 297 B into the shared code. A frame uploads about 35 KB with
its maps, and 1761769 B of the 3 MiB is left.

Splitting the frames costs the total about 6 KB: chunks compress apart, and each
names the shared chunks it imports.

_Measured 2026-12-25 — `bun run --cwd cire/invites build`: the guard's own lines.
The cost of the split and the fourth frame were measured the same way on
2026-12-23_

### The three landing sites set to what main builds

No library is in this growth. cire/landing's demo form draws `@shared/ui`'s
Input and `@cire/ui`'s Button, so each class those two gain is in its script
and its stylesheet, whether the form uses the state or not.

| App            | Row was |     Now | What grew                                                                                                                                                                                                                                |
| -------------- | ------: | ------: | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| cire/landing   | 74047 B | 74938 B | the search field's clear button in the shared Input (englishstreetventures/osn#2953) +838 B, the pressed state of the shared Button (englishstreetventures/osn#2961) +168 B, its own `global.css` (englishstreetventures/osn#2968) +16 B |
| musubi/landing | 35325 B | 35328 B | its stylesheet, from Tailwind 4.3.3 to 4.3.5 (englishstreetventures/osn#2899)                                                                                                                                                            |
| pulse/landing  | 38448 B | 38452 B | the same                                                                                                                                                                                                                                 |

The brand's marks in cire/landing's nav then add 78 B, which makes its row 75016 B.

cire/landing's three steps come to more than its row's rise, because the row
was measured on a stack whose base stood 131 B above main's 73916 B.

_Measured 2026-12-22 — a clean build of each site at each of those commits and
at the one before it, in one worktree, reading the guard's `dist/_astro gzip
total`_

## `scripts/guard-first-load.ts` — what a page downloads first

```
bun run scripts/guard-first-load.ts <package-dir>   # one app, already built
bun run scripts/guard-first-load.ts --all           # every app, what ci.yml calls
```

It opens each page an app built and adds up what a browser fetches before the
page can be used. Two sizes, in gzip bytes at level 6:

- **First load**: the JS and CSS the page starts with, plus its inline scripts
  and styles. The guard takes the page's own islands, scripts and stylesheets
  as roots and follows static imports through the client manifest
  (`.vite/manifest.json`). An island counts whenever it hydrates. Chunks behind
  a dynamic `import()` are lazy: each is named with its size and not added.
- **First paint**: the HTML with its inline CSS, plus any stylesheet or blocking
  script in `<head>`, since those hold up painting.

### The limits

`scripts/first-load-budgets.txt` holds them, and only this guard reads it. The
most specific row wins, and only that row applies. The apps and their modes come
from `scripts/bundle-size-budgets.txt`, so a row there puts an app under this
guard too. `worker` mode renders the guest site's own routes: a second Worker app
needs code here.

| Page                          | Size        |    Limit | Over it                                    |
| ----------------------------- | ----------- | -------: | ------------------------------------------ |
| cire/invites, basic invite    | first load  | 150000 B | fails CI                                   |
| cire/invites, basic invite    | first paint |  14000 B | fails CI                                   |
| cire/invites, premium invite  | first load  | 285000 B | fails CI                                   |
| cire/invites, premium invite  | first paint |  15000 B | fails CI                                   |
| every other page of every app | first load  | 150000 B | `::warning::` naming the page and its size |

The basic invite's two are the owner's (englishstreetventures/osn#2786), so a
page over one gets smaller; the row never goes up. A new connection's first
round trip carries about 14 KB, which is why the first screen has to fit in it.

A **premium invite** is one whose wedding has an envelope. Its opening plays the
3D scene before the page can be used, so the guard adds that chunk though the
page imports it lazily. Its first-load limit was set about 9.5 KB over the
measured size, under half of what an animation library adds, and now has about
11.5 KB of room. It is the row that catches such a library: the basic limit has about 24.2 KB of room. Raise it only
for a change to the envelope or the invite that was measured. Its first paint is
over 14 KB, because the envelope's inline style and script add about 1.1 KB, and
its row is the measured size rounded up.

| Page                                     |                 First load |             First paint |
| ---------------------------------------- | -------------------------: | ----------------------: |
| basic invite, classic / gala / atelier   | 124791 / 125152 / 125824 B | 13503 / 13634 / 13903 B |
| premium invite, classic / gala / atelier | 272463 / 272820 / 273515 B | 14569 / 14690 / 14951 B |

_Measured 2026-12-25 — `bun run --cwd cire/invites build`, then `bun run
scripts/guard-first-load.ts cire/invites`_

cire/host's `/` is the one page of the other apps over 150 KB, at 358896 bytes.

_Measured 2026-12-22 — `bun run scripts/guard-first-load.ts --all` on builds with
main at f276bd9fd_

### How an invite is measured

An invite has no HTML file: the Worker renders it per request. The guard imports
the built Worker (`dist/server/entry.mjs`), answers its one API call from a
fixture in the script, and reads the page that comes back. No port, no network
and no clock, so one build always gives one number: the guard renders three
times, drops the first, and fails if the other two differ. It finds the design
packs in the manifest (`src/<dir>/<pack>/InviteHeader.tsx`) and prints a line
for each. It renders the gift list once for each pack, and once with the invite
read failing, where the page falls back to classic.

It also fails when the measurement would be false or the page would look broken:
a pack whose critical CSS is not in its head, whose stylesheet is not right
under its hero with a script that waits for it, or which has no inline picture
ahead of that stylesheet for Safari to paint with
([[cire-invite-designs#First paint]]), an invite that can load a file from
another pack's folder, now or behind an `import()`, a page whose stylesheet
holds another pack's `[data-unlock-pack]` rules or lacks its own
([[cire-invite-designs#One frame's files]]), an inline style that imports another
sheet, an API call the fixture does not answer, a page that shows the built-in
defaults instead of the fixture, a file the manifest does not hold, or a missing
build.

### What it does not hold

- **A long story.** The fixture is the seeded wedding, with a story of about 230
  characters. The API allows 4000, and the story is in the HTML twice: as text
  and as its island's props. An invite passes 14000 bytes somewhere past 900
  characters in gala and 1100 in classic, depending on the words. Such a page
  works as any other; its first screen may take a second round trip.
- **Idle prefetches.** Once an invite has loaded and is idle it fetches `EventSheet`,
  `EventCard` and its pack's `UnlockReveal.motion`, about 33 KB, so the unlock
  does not wait on them. They come after the page can be used, so they are on
  the lazy list and not in the first load.
- **What a deploy adds.** CI builds with no `PUBLIC_*` values. With a build SHA,
  a Turnstile sitekey and the site and API addresses set, first paint grows by
  about 90 bytes and first load by about 610.
- **How it paints.** The guard reads bytes. The `cire-invite-first-paint` flow
  holds the stylesheet back and checks what is on screen, on the dev server; no
  recurring check opens the built page in a browser. None opens any page in
  WebKit either: CI installs Chromium alone, so for Safari the guard checks that
  the picture it needs is in the HTML, not that Safari paints.

_Measured 2026-12-22 — the built Worker rendered in-process with three pieces of
English prose of rising length as the story, gzip level 6. The idle figure is
what the three chunks add to the JS closure on main at 8c158cfbc. The deploy
figure is the guard's own, on `bun run --cwd cire/invites build` with those four
variables set._

### Where it runs

In `ci.yml`'s `build-test` job, right after the size guard, on the `dist/` the
Build step made. It is not part of an app's `build` script and no deploy runs
it: it gates a pull request, and a deploy builds the commit that passed.
`scripts/tests/guard-first-load.cli.test.ts` breaks a fixture build each way the
guard can miss and holds the CI step; `guard-first-load-frames.cli.test.ts`
beside it plants one pack's files in another's page. That check goes by the
manifest's keys, which name entries and lazy chunks, not a module folded into
one: `cire/invites/tests/frames/frame-imports.node.test.ts` holds those, from the
source.

## `scripts/check-astro-test-routes.ts` — the `src/pages` check

Astro routes every file under `src/pages` into a live page, except one whose
name — or an ancestor directory's name, anywhere between `src/pages` and the
file — starts with `_`. A `*.test.ts`/`*.spec.ts` left un-prefixed there is
therefore built and deployed as a real route, which is exactly how
cire/invites picked up 119 KB gzip of vitest. This check walks all six apps'
`src/pages` looking for that shape.

A name fails when it contains `.test.` or `.spec.`, or the word `fixture` in
any case (`fixtures.ts`, `invite.fixture.ts`, `InviteFixture.ts`), and has no
`_` prefix on it or an ancestor. Directory names are checked the same way,
because every file under an un-prefixed `fixtures/` is routed whatever it is
called; a failing directory is reported once. A real page whose name holds
the word — a sports `fixtures.astro`, say — has to be renamed, since a `_`
prefix would take it off the site. Any un-prefixed symlink fails too, because
Astro follows it and routes whatever it points at.

A `_` prefix satisfies this check alone. The next step in the same job,
[check-tests-outside-src.ts](../../scripts/check-tests-outside-src.ts), refuses
any test or spec file and any symlink under a workspace's `src/`, prefixed or
not ([[testing-patterns#Directory Layout]]). So this check's message sends a
test or spec file to the package's `tests/` and asks for a symlink to be
replaced; only a fixture or a matching directory is told it may take the prefix.

It needs no build and no per-app baseline — a plain directory walk — so it runs
in the fast `lint` job in `ci.yml`, not `build-test`. A listed app with no `src/pages`, or an empty app list, fails the check: finding zero routes and printing the success line is the empty pass this guard exists to stop.

## `scripts/check-astro-fonts.ts` — the font check

Astro's Google Fonts fetch fails without a sound. Astro builds unifont with `throwOnError: false`; when a fetch fails it finds no data for the family and skips it, so `astro build` exits 0 and the site ships with fallback fonts. The check reads the build output and fails unless `dist/_astro/fonts/` holds files, at least one `@font-face` rule exists (in a CSS file, or inlined into a page's `<style>` block, where Astro puts it when it is small), and every family the app's `astro.config.mjs` declares is present.

It runs as a second `&&` command in the `build` script of cire host, cire landing and cire vendor, so a failure fails the turbo task and turbo never caches the broken build.

## `scripts/guard-d1-migration-cost.ts` — the D1 rebuild-cost guard

Same shape, different number: what a **job** spends against a **quota**, rather
than how big an artefact is.

The cire dev deploy crossed a hard ceiling by growing. Every
`ALTER TABLE ... DROP COLUMN` added to the migration chain made each from-zero
rebuild a little dearer, and on 2026-09-09 thirteen merges spent 104,091 D1 rows
written against a free-tier limit of 100,000 a day account-wide
(englishstreetventures/osn#979). No commit was wrong; no version of the job failed a test.
[[free-tier-limits]] holds the ceiling itself; [[dev-environment]] holds what the
rebuild now does.

```
bun run scripts/guard-d1-migration-cost.ts --all              # every chain — what ci.yml calls
bun run scripts/guard-d1-migration-cost.ts <migrations-dir>   # one chain
```

### What it counts, and how tight the correlation is

The measurement is local and offline — no D1 call. The guard replays every
`.sql` file in the chain into an in-memory `bun:sqlite` database and counts
**schema writes**: one per statement that changes the schema, two for a
statement that makes SQLite rebuild a whole table (`ALTER TABLE ... DROP
COLUMN`). Rows that a data statement in a migration really writes are counted
exactly, from SQLite's own `changes`. Replaying rather than parsing means a
chain that no longer applies fails the guard instead of measuring cheap.

`bun:sqlite` cannot report D1's rows-read/rows-written accounting, so the row
figure is a **proxy priced by one constant**: 27 D1 rows written per schema
write. A from-zero rebuild runs against empty tables, so nearly all of what it
spends is schema churn — D1 bills a table rebuild whatever the table holds — and
the constant asserts that each schema statement therefore has a roughly fixed
price. One measurement fixes it; a second only bounds it.

**The hard anchor.** One `ALTER TABLE ... DROP COLUMN` on
`wedding_invite_customisations`, against a table with no rows in it, cost **54
D1 rows written** — two schema writes at 27 apiece.
_Measured 2026-09-10 — `bunx wrangler d1 insights cire-db-dev --time-period=7d --sort-by=writes --limit=200`. The `--limit` is the point: it returns the 200 heaviest queries, not the week._

**The soft anchor**, which agrees within about a fifth and no better. The
57-file chain squashed by englishstreetventures/osn#984 measures 269 schema writes here, and
its rebuild cost **8,007 D1 rows written** in total — but that total covers
drop, replay _and_ seed, so it bounds the chain only once the seed is taken off,
and the seed's cost is the part not known precisely.
<!-- 8,007 is unverified here: taken from [[free-tier-limits]] and the englishstreetventures/osn#979 investigation, not re-derived -->

|            Bound on the constant | Where it comes from                                                                                                                                                                                                                                                                                                                           |
| -------------------------------: | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **≤ 22.1** rows per schema write | `cire/db/seed/dev-seed.sql` inserts **2,063 tuples**, and D1 bills index entries as rows written too, so the seed cost at least that. The chain is then at most 8,007 − 2,063 = 5,944.<br>_Measured 2026-09-10 — replay `cire/db/migrations/0001_initial.sql` then `cire/db/seed/dev-seed.sql` into `bun:sqlite` and sum SQLite's `changes`._ |
|     **27** rows per schema write | The hard anchor above — the only figure measured directly.                                                                                                                                                                                                                                                                                    |

> [!warning] The "89% schema, 11% seed" split does not settle this
> That split is taken from the **200 heaviest queries** — 56,852 rows written
> across those 200, against roughly 409,000 on the database over the week's
> rebuild days — so it is a share of a sample, not a share of a rebuild.
> Multiplying 8,007 by 0.89 is not sound: the seed cost it implies, 881 rows,
> is below the seed's own floor of 2,063, which is the tell that the sample
> over-represents schema statements. Neither sampling figure was re-derived
> when this section was written.

So the constant sits somewhere around **22 to 27**, and the guard uses 27: the
top of the band, the only directly measured point, and the safe side, since
over-stating a rebuild is the error that does not lose a day's quota.

> [!important] What the uncertainty touches
> The **schema-write count is exact** — counted, not modelled — and it is what
> to trust. Every **row** figure on this page or in the guard's output, and
> every "replays a day" derived from one, carries the 22–27 band: read them as
> indicative, and as pessimistic by up to about a fifth rather than optimistic.
> The guard prints its line in schema writes beside the row budget for that
> reason, so the threshold can be read without the constant.
>
> Three things sit outside the number on purpose: the **seed** a full dev
> rebuild runs after the replay (2,063 tuples, on top), the per-file
> `d1_migrations` ledger insert (folded into the constant, which over-charges a
> short chain slightly), and **rows read**, whose ceiling is 5,000,000 a day
> against 100,000 written and has never been the binding one.

### The budget — mirrors `scripts/d1-migration-cost-budgets.txt`

**This table is documentation, not enforcement.** The `.txt` file is what the
guard reads; if the two disagree, it is right and this page is stale.

| Chain                | Schema writes now |    Line | Priced at 27 | Replays a day (indicative) |
| -------------------- | ----------------: | ------: | -----------: | -------------------------: |
| `cire/db/migrations` |           **182** | **250** |   4,914 rows |                        ~20 |

_Measured 2026-12-18 — `bun run scripts/guard-d1-migration-cost.ts --all`._

The chain is one baseline file, one `CREATE` per table, index and trigger
(54 tables, 105 indexes, 23 triggers), squashed on 2026-12-18. The line is 250
schema writes (6,750 rows), 50 above it. A squash cannot go below the schema's
own object count, so that count is the floor: with the schema at 182 objects, a
squash alone left 18 writes under the old line of 200, less than the next
feature migration. The owner chose to squash and raise the line to 50 above the
new baseline (englishstreetventures/osn#2915).

The left two columns are exact; the right two move with the constant. For
scale, the chains the baseline stands for replay at more:

| Chain                                                                                   | Files | Schema writes | Priced at 27 |
| --------------------------------------------------------------------------------------- | ----: | ------------: | -----------: |
| `cire/db/migrations-archive/long-lived` (dev's and production's since the first squash) |    35 |           248 |   6,696 rows |
| `cire/db/migrations-archive` (the original chain)                                       |    81 |           351 |   9,479 rows |

_Measured 2026-12-18 — `bun -e 'import { measureChain } from "./scripts/guard-d1-migration-cost.ts"; console.log(measureChain("cire/db/migrations-archive/long-lived"), measureChain("cire/db/migrations-archive"))'`._

To see the guard fail, lower the row in the budgets file below 4,914 and run
it. When the chain reaches the line, squash it into a fresh baseline again —
`cire/db/README.md` has the method — and raise the line only when the schema's
own object count has come near it.

**Note the arithmetic on the first 57 archived files does not reproduce 8,007.** At 27
it prices at 7,265 and the seed floor is 2,063, which sums past the reported
total — which is another way of saying the true constant is nearer the bottom
of the band than the top, and that the guard is deliberately charging more than
a rebuild probably costs.

### Why the headroom is several migrations, not a hair

The rule further up this page — headroom smaller than the smallest mistake —
assumes a baseline that is not supposed to move. A migration chain is supposed
to grow, and the mistake here is not one bad migration: nothing in the chain
that went over the ceiling was wrong. So the line sits a real step above the
squashed baseline: 50 schema writes over 182, two to eight ordinary
migrations. A budget tight enough to trip on one ordinary feature migration —
`0057_registry` was 15 schema writes on its own, `20261215133320_guest_comms`
14, the seating floor view 22 — would be raised on sight every few pull requests, which is the failure the
second rule names. The headroom is not a doubling of the baseline because a
squash needs no production step (`cire/db/README.md` §Squashing the chain): a
tighter line costs one more squash, until the schema's own object count nears
it. The
headroom is in the exact unit, so it holds wherever in the 22–27 band the
constant really sits.

The other half of that: **this guard has a remedy the bundle guards do not.**
Squashing the chain into a fresh baseline puts the number back down instead of
moving the line up: the 248 schema writes of the chain dev and production ran
rebuild as a 182-write baseline. Reach for that before raising the budget; once
the baseline itself nears the line, only a raise helps.

### Where it runs

One step in `ci.yml`'s `script-tests` job. That job does no `bun install` on
purpose, and the script imports `bun:sqlite` and Node built-ins and nothing
else, so it belongs there rather than in `build-test`. Its own tests
(`scripts/tests/guard-d1-migration-cost.test.ts` for the measurement,
`.cli.test.ts` for exit codes and messages) run in the same job under
`bun run test:scripts`, and one of them re-asserts the committed budget against
the committed chain — so a migration that busts it fails the tests as well as
the guard step.

## `scripts/guard-lint-warnings.sh` — the lint-warning-count guard

Same shape again, a fourth time: `oxlintrc.json`'s categories put every
non-`correctness` finding at `warn`, so `bun run lint` exits 0 whatever the
warning count is — the CI step at `ci.yml`'s `lint` job proved only that no
error-level rule fired. Over one recent epic the count drifted 1020 → 1035 →
1037 → 1061 with no CI step noticing, and the only way to know was to read
the number by hand on every branch (englishstreetventures/osn#1008). Some of the rules
sitting at `warn` are repo-specific and exist because the mistake they catch
actually happened — `house/no-tracker-ref-in-comment`,
`house/no-non-subscribing-store-read` — and with nothing enforcing the total
they are advisory notes nobody reads.

```
scripts/guard-lint-warnings.sh                  # push to main: count <= ceiling
scripts/guard-lint-warnings.sh --base HEAD^1    # pull request: also no more than the base
scripts/guard-lint-warnings.sh --count          # release.yml: print the count
scripts/guard-lint-warnings.sh --lower-to <n>   # release.yml: lower the ceiling to <n>
```

**The ceiling** lives in `scripts/lint-warning-ceiling.txt` — one integer,
alone on the first non-comment line; nothing else names it. A count above it
fails. A count below it passes and the file is left alone: a branch that
removes warnings never edits it, so two such branches merge in either order
with no conflict on that line. `release.yml` lowers the number on `main`
after the merge.

### Two checks, so the ceiling can lag without letting anything in

| Check                            | Runs                           | Fails when                                                                                |
| -------------------------------- | ------------------------------ | ----------------------------------------------------------------------------------------- |
| Absolute                         | every run                      | the count is above the ceiling                                                            |
| Against the base, `--base <rev>` | pull-request CI, with `HEAD^1` | the tree has more warnings than `<rev>`, beyond any raise of the ceiling the branch makes |

The absolute check alone would leave slack. Between a merge that removes
warnings and the release commit that lowers the file, the ceiling sits above
`main`'s count, and a branch whose CI ran in that gap could add warnings up
to the difference. `main`'s required checks are not strict, so a green check
from that gap stays green. The check against the base closes the gap: CI
tests the merge commit, and `HEAD^1` is the `main` it was merged with, so
every branch is held to "no more warnings than the `main` it lands on". That
is this page's second rule for this guard: zero headroom, measured against
the base rather than against a file. A stale green check stays valid as well,
because a branch's effect on the count adds onto whatever `main` holds later.

The base is measured with its own toolchain. The guard writes the base
commit's tree out through a temporary index (the working tree, the real index
and the worktree list are untouched), runs `bun install --frozen-lockfile
--ignore-scripts` there, and lints it with that tree's own oxlint, plugins and
`oxlintrc.json`. A branch that bumps oxlint or a lint plugin is therefore
compared old tools against new, and warnings the bump adds count as warnings
the branch adds. A failure names the rules that rose against the base and the
one ceiling value that would pass.

_Measured 2026-10-15 — `bash scripts/guard-lint-warnings.sh --base HEAD` on a
warm local bun cache: 879 against 879 in 15.6 s, where the plain
`bash scripts/guard-lint-warnings.sh` takes 3 s._

### How the ceiling moves

- **Down, on `main` only.** On each merge, `release.yml`'s `lint-count` job
  counts the warnings (`--count`) with a read-only token, no stored
  credentials and no install scripts, so oxlint and its plugins never run
  inside the `release` job, which holds `RELEASE_TOKEN`. That job checks the
  count is a plain number of at most nine digits, runs `--lower-to <count>`,
  and `scripts/release-commit.sh` commits the new value line in the same
  commit as the version bumps — `chore: version packages, lower the
  lint-warning ceiling`, or `chore: lower the lint-warning ceiling` when the
  merge carried no changeset. `--lower-to` never raises the number and leaves
  the file untouched when it already matches, so a re-run makes no empty
  commit. `lint-count` skips the bot's own commits, which never change the
  count. The split does not stop code in `lint-count` reaching `main`'s
  dependency cache — on a hosted runner any step can reach the runner's own
  token — so the `release` job restores no cache and installs from the
  registry against `bun.lock`.
- **Up, in a pull request, on purpose.** When a branch adds warnings it means
  to keep, the failing guard names one number: set the value line to it and
  put the branch and date in the line's trailing comment. Two raises open at
  once then conflict as text instead of merging to one number. A raise open
  while the bot lowers the line conflicts too; after the rebase the owner
  green-lights ([[stacked-prs#Rebasing a stack]]), run the guard again and take
  the number it names.
- **Never down in a pull request.** Lowering by hand puts every such branch
  back on the one line that conflicts.

Before pushing, run the check CI runs:

```bash
bash scripts/guard-lint-warnings.sh --base "$(git merge-base origin/main HEAD)"
```

**If the file and this page ever disagree, the file is right** — the same rule
the bundle table above states for itself.

### Counting method

oxlint's human-readable output (what `bun run lint` prints) has no summary
line in the version this repo pins — a clean run ends on the last diagnostic,
nothing after it. `bun run lint`'s own line count is not safe to use as a
proxy either: `bun run <script>` prints its own `$ oxlint -c oxlintrc.json .`
echo line, on **stderr**, so `wc -l` over it counts the diagnostics when the
streams are separate and one more than that whenever anything merges them
(`2>&1`, a CI log, a terminal). A line count that changes with redirection is
not a measurement.

The guard instead runs oxlint directly (bypassing the package.json script
and its echo line) with `--format=json`, which gives one object per
diagnostic with an explicit `"severity": "warning" | "error"` field stamped
by oxlint itself. Filtering on that field is exact regardless of message
wording, file paths, or how the human-readable format is laid out — unlike
`grep -c " warning "`, which the field also protects against a rule's own
message text or a file path containing that word. `scripts/lint-warning-count.ts`
does the counting and the per-rule breakdown; `scripts/guard-lint-warnings.sh`
owns running the real oxlint, reading the ceiling file, and the pass/fail
decision.

_Measured 2026-09-11 — `bun run lint | tail` ends on the last diagnostic line
with nothing after it, and `bun run lint | grep -c "Found \|Finished in "`
returns 0: this pinned oxlint prints no summary line to grep for at all. The
JSON count and the human-readable line count were cross-checked against each
other, not just asserted: `oxlint -c oxlintrc.json . --format=json` filtered
to `severity: "warning"` reports 1061, `bun run lint 2>/dev/null | wc -l`
reports the same 1061, and `bun run lint 2>&1 | wc -l` reports 1062 — the
diagnostic count plus the one `$ oxlint ...` echo line `bun run` writes to
stderr._

### Where it runs

Its own step in `ci.yml`'s `lint` job, after the existing `bun run lint`
step and before `Format check` — deliberately separate from that step so "a
rule errored" (Lint fails) and "the warning count moved" (this guard fails)
read as two different failures rather than one step failing for either
reason. On a pull request the step runs `--base HEAD^1`, which is why the job
checks out with `fetch-depth: 2`: the merge commit arrives with both parents.
On a push to `main` it runs the absolute check alone. `release.yml` runs
`--count` and `--lower-to` as above.

Three test files, for the three things that can go wrong independently:

- `scripts/tests/lint-warning-count.test.ts` (+ `.cli.test.ts`) — pure
  counting logic, run in `script-tests` like everything else under
  `scripts/tests/` (no `bun install`, since counting from a fixture JSON
  report needs no oxlint invocation at all).
- `scripts/tests/guard-lint-warnings.test.sh` — the shell script end to end,
  against small fixture projects and git repositories with their own
  `oxlintrc.json`, but run with the REAL oxlint binary from this checkout's
  `node_modules` (`LINT_WARNING_OXLINT_BIN`). It covers every mode: two
  branches that each remove a warning merging in either order, a branch that
  adds one, the lagging-ceiling case the absolute check alone lets through,
  the first parent of a real merge commit, a branch that turns a rule on, and
  a base installed from its own lockfile and linted with its own oxlint. That
  real binary, and the cases that install oxlint into a fixture, are why it
  runs as its own step in the `lint` job, after `bun install` —
  `script-tests` does none, on purpose (see that job's own comment in
  `ci.yml`). Those installs can reach the registry, so on a pull request the
  step runs the suite only when the guard, the counter, the test,
  `package.json`, `bun.lock` or `.bun-version` changed; it runs on every push
  to `main`.
- `scripts/tests/release-commit.test.sh` — the release job's commit step,
  `scripts/release-commit.sh`, in throwaway repositories with a bare remote:
  what it stages, which message it picks, that it commits nothing when
  nothing it owns changed, and that a push behind the remote fails. It needs
  only git, so it runs in `script-tests`. The job wiring around it —
  `lint-count`'s skip, `needs` and the count it hands over — runs only on
  `main`.

> [!warning] What the two checks do not catch
>
> - **Branches that interact.** Each branch is measured against its own
>   base. Two branches that are each fine alone can still raise the count
>   together, through a rule that reads more than one file. `main`'s own CI
>   then fails the absolute check, and while `main` is over its ceiling every
>   pull request fails it too, until one removes the warnings or raises the
>   ceiling.
> - **A ceiling that stays high.** The file sits above `main`'s count until a
>   Release run lowers it. A run that loses a push race (`! [rejected] main ->
>   main (fetch first)`) or fails at `bun run version` lowers nothing; the
>   next run measures again and catches up. Pull requests are held against
>   their base meanwhile, so the lag loosens only the absolute check on
>   `main`. The release job starts only after `lint-count` finishes,
>   which lengthens the time in which it can lose that race; a lost race
>   delays the version bump and the lowering to the next run, and loses
>   neither.
> - **A stacked branch** is measured against its parent branch, whose
>   vendored anti-slop tree this job does not verify; the parent's own CI
>   did, and the job holds a read-only token.

## Related

- [[free-tier-limits]] — the D1 ceilings this guard is measured against
- [[dev-environment]] — what the nightly cire dev rebuild does and costs
- [[cire-development]] — why cire/invites' bundle is shaped the way it is
  (sessions off, SSR minification, why `zod` stays)
- [[frontend-patterns]] — general Astro/Solid patterns
- [[review-findings]] — how the review findings these guards answer are
  tagged and filed
