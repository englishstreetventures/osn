---
title: "UI SDK pilot: cire/host's colour picker and command palette"
tags:
  - decision
  - frontend
  - performance
  - accessibility
  - cire
related:
  - "[[component-library]]"
  - "[[native-dialog-over-kobalte]]"
  - "[[bundle-size-guards]]"
  - "[[frontend-patterns]]"
  - "[[cire-host-portal-layout]]"
  - "[[decisions/README]]"
last-reviewed: 2026-12-31
---

# UI SDK pilot: cire/host's colour picker and command palette

`cire/host`'s `ColorPicker` and `CommandPalette` are built on UI SDK
(`@ui-sdk/solid` and `@ui-sdk/core`, pinned to `0.1.0-beta.26`), not Kobalte.
So are the rest of `cire/host`'s own popovers and tooltips
(englishstreetventures/osn#2802). `@shared/ui`'s `Dialog`, `DropdownMenu`,
`Popover`, `Tooltip` and `Tabs` are on UI SDK too, `Modal` is the platform
`<dialog>` ([[native-dialog-over-kobalte]]), and no `package.json` lists
`@kobalte/core` (englishstreetventures/osn#2805). The pilot
(englishstreetventures/osn#2714) asked whether `@shared/ui` should move its
primitives to UI SDK. **The owner decided on 2026-12-11 to move off Kobalte**:
"we're moving off of kobalte anyway". Every overlay, menu, tab set and tooltip
moves to UI SDK in five phases (englishstreetventures/osn#2800), designed in
[`docs/superpowers/specs/2026-12-11-kobalte-to-ui-sdk-design.md`](../../docs/superpowers/specs/2026-12-11-kobalte-to-ui-sdk-design.md).
This page records what the pilot found, which the move builds on, the
Kobalte baseline it is measured against ([[#The Kobalte baseline]]), and
`cire/host` measured the same way with Kobalte gone ([[#With Kobalte gone]]).

## The alternatives

| Option | What it is | Outcome |
|---|---|---|
| Kobalte 2.1 | `@kobalte/core`'s colour area, slider and swatch in a `Popover`; the palette's list drawn by hand in a Kobalte `Dialog` | What the two parts were. Two defects, below |
| UI SDK `0.1.0-beta.26` | `ColorPicker` inside a UI SDK popover (`@shared/ui`'s `Popover`, which wraps UI SDK's); `Command` inside UI SDK's `Dialog` | What the two parts are now |
| Move `@shared/ui` to UI SDK | Every primitive on UI SDK, Kobalte removed | Chosen on 2026-12-11 — see [[#The decision]] |

Both packages are pinned to beta.26 exactly: a caret range would let the next
lockfile change take a newer beta, which may break.

## What the pilot found

### Two defects on Kobalte, gone on UI SDK

- **The colour picker could not be used inside the event drawer.** The drawer
  is a `showModal()` `<dialog>`. Kobalte portals the picker's panel to
  `<body>`, outside the dialog, so the browser makes it inert and paints it
  under the drawer: a press lands on the drawer, and a typed hex never reaches
  the swatch. UI SDK shows the panel in the top layer (`popover="manual"`),
  and the picker passes the drawer's `<dialog>` as the popover's `container`,
  so the panel sits over the drawer and inside it — the bug class
  [[top-layer-over-z-index-stack]] removes on the guest site.
- **Escape dropped the focus to `<body>`.** Kobalte's palette dialog has no
  trigger to give the focus back to, since ⌘K opens it. UI SDK's `Dialog`
  returns it to the element focused before it opened.

The E2E flow `cire-event-details` checks both, and on Kobalte both checks fail:
the picker's at its first press over the drawer, the palette's at the focus
check after Escape.

### A defect neither library caused

The event drawer's dress-code swatches were a keyed `<For>` over objects that
every edit replaces, so each keystroke in a swatch's name re-created the row:
the name field lost the focus after one letter ("Gilt" typed as "G"), and a
colour change unmounted the open picker. The rows are now `keyed={false}`. The
pilot's new E2E section found it.

### What changes with UI SDK

- **Below the Popover API, the picker renders inside its dialog.** UI SDK's
  top layer needs the Popover API (Chrome 114, Firefox 125, Safari 17). The
  support floor is lower (Chrome 111, Firefox 114, Safari 16.4,
  [[frontend-patterns#Supported browsers]]); there UI SDK portals a popup to
  `<body>` with a `z-index`, as Kobalte did, unless its `container` is set. The
  picker sets `container` to the nearest `<dialog>` that holds it, so inside
  the drawer the panel renders in the drawer and takes a press; outside a
  dialog it leaves `container` unset and UI SDK's default holds
  (`tests/components/ColorPicker.browser.test.tsx`, which removes
  `showPopover` to stand in for such a browser and opens the picker in a
  scrolled event drawer).
- **The highlight arrives a task later.** The palette's first highlighted row
  and its "Nothing matches" line appear a task after the list renders, not in
  the same flush. The component tests wait for them.
- **Escape closes the palette whatever the field holds.** UI SDK's `Command`
  clears a held query on the first Escape and reports it to `onQueryChange`
  with the reason `"escape-key"`; the palette closes there instead of clearing
  the field. With no query, the Escape reaches the `Dialog`, which closes.
  Either way the focus goes back to the element focused before ⌘K
  (`tests/components/CommandPalette.browser.test.tsx`). UI SDK ignores an
  Escape that ends an input method's conversion, so a half-typed word does not
  close the palette.
- **Home and End move the highlight.** UI SDK leaves them to the text field; the
  palette moves the highlight to the first or last row, as it did.
- **A closing popup waits for every animation inside it.** UI SDK keeps a
  closing popup mounted while any animation or transition runs on it or inside
  it. `cire/host/DESIGN.md` §4 says menus and the palette close at once, so the
  entry keyframes sit on `[data-open]`, which closing removes, and
  `[data-ending-style]` sets `transition: none` on the panel and everything in
  it. beta.26 still waits for a transition that was running inside when the
  close began: without the rule, a picker or palette closed with one running
  stays mounted past the next frame (`ColorPicker.browser.test.tsx` and
  `CommandPalette.browser.test.tsx`, "leaves in one frame with a transition
  running inside it").
- **A closing popup's exit can go unseen.** UI SDK waits for an animation that is
  pending, or whose start time is at most 2 ms behind the page's clock; the
  2 ms covers Chromium, which can report a new animation's start a rounding
  error late, and a release that compares exactly removes the popup with no
  exit now and then (`shared/ui/tests/overlay-motion.browser.test.tsx` fails on
  one). It also removes the popup on a timer, 50 ms after the exit should have
  ended. An exit lasts 80 ms, so a page busy for longer than both drops it
  before `animationstart`. A test that listens for an exit sets `--ui-dur-exit`
  long and finishes the animation itself, as `cire/host`'s
  `overlay-curves.browser.test.tsx` does.
- **The hue track is the house's.** UI SDK's own slider background paints each
  hue at the chosen saturation and brightness, so for a grey swatch it is one
  flat band. The `hue-track` utility paints every hue at full saturation, as
  Kobalte's did.
- **`spellcheck={false}` renders nothing.** Under Solid 2 it leaves the
  attribute off, and a text field with no `spellcheck` is spell-checked. The
  palette's field takes the string `"false"`, as it did on Kobalte.

By `magick compare`, the palette's screenshots are Kobalte's at 1440px in both
themes and differ by under one pixel at 390px. The picker's panel differs only
at the saturation square's thumb, which now sits on the chosen colour's exact
point, and its thumbs take the house focus ring. The picker's trigger takes the
house control look and focus ring, the date picker's trigger's, with a focus
outline under forced colours (`tests/components/ColorPicker.browser.test.tsx`).

### The bytes

| Build | Total | First load | Opening ⌘K the first time | Opening an event's drawer |
|---|---:|---:|---:|---:|
| Kobalte | 517266 B | 280722 B | 4383 B | 31747 B |
| UI SDK | 595587 B | 279611 B | 64873 B | 78763 B |

*Measured 2026-12-11 — `rm -rf cire/host/dist && CLAUDECODE= bun run --cwd
cire/host build` on `feat/cire-host-ui-sdk-pilot`, and the same build with the
five changed sources taken from `2dff8dfe7`; method and split in
[[bundle-size-guards]] §`cire/host` raised for the UI SDK pilot. The colour
trigger then took the house control look; the final branch measures 595498 B,
the budget line.*

On `0.1.0-beta.25` the same build measures 601938 B, 6440 B more: 6412 B of UI
SDK's own code, with its popup engine 4314 B of that, and 28 B for this
branch's `container`, Escape and long-query wrap changes. The split by chunk is in
[[bundle-size-guards]] §`cire/host` raised for UI SDK beta.25.

*Measured 2026-12-11 — `rm -rf cire/host/dist && CLAUDECODE= bun run --cwd
cire/host build` on `chore/cire-host-ui-sdk-beta-25` and on `9d55da1fd`, and
on the branch with `ColorPicker.tsx` and `CommandPalette.tsx` taken from
`bff332417` (601910 B).*

The first load does not move: both parts were lazy and stay lazy. What grows is
what a lazy part fetches. On the pilot's beta.24 the first ⌘K downloaded 65 KB
gzip instead of 4 KB, because the palette used Kobalte's `Dialog`, already on
the page, and brought UI SDK's popup code (43 KB) with it. On beta.25 the first
⌘K downloads 70454 B, the popup code 47556 B of it. That code is a second copy
of what Kobalte already does for every other overlay. The total does not come
back under the 477404 B line set before Solid 2, and cannot while both
libraries ship: the budget is the measured total.

*Measured 2026-12-11 — the beta.25 build above: the `CommandPalette` chunk and
its static imports that `OrganiserApp`'s chunk and its static imports do not
hold, each measured with `gzip -nc | wc -c` and summed.*

### Code owned

| File | Kobalte | UI SDK |
|---|---:|---:|
| `ColorPicker.tsx` | 250 lines | 232 lines |
| `CommandPalette.tsx` | 310 lines | 274 lines |

*Measured 2026-12-11 — `git show <commit>:cire/host/src/components/<file> | wc -l`,
Kobalte at `d2a9e5842`, UI SDK on `chore/cire-host-ui-sdk-beta-25`.*

UI SDK draws the palette's list: the `listbox` and its option ids, the
arrow keys and Enter, wrapping, scrolling the highlighted row into view,
`aria-activedescendant` and the Escape key all come from it. The palette keeps
its matcher, Home and End, and the choice to close on Escape rather than clear
the field. The picker keeps its own Hex field: UI SDK's `ColorPickerInput` reads
any CSS colour on Enter or blur and silently puts the field back otherwise,
which would lose the "Needs 6 digits — kept …" note.

## The decision

**Move off Kobalte to UI SDK, one project to its end.** The owner decided it on
2026-12-11 ("we're moving off of kobalte anyway"), with the order and shape in
the design (englishstreetventures/osn#2800): `cire/host`'s own popovers first,
then `@shared/ui`'s popover family, its `Dialog`, and last its menus and tabs
with `@kobalte/core` removed. `@shared/ui` keeps house components built on UI
SDK, so a beta's breaking change is fixed in one place.

- **While both ship, every app pays twice.** UI SDK's popup code repeats
  Kobalte's, which is why the move ran to its end rather than stopping at a few
  parts. With Kobalte gone, `cire/host`'s UI SDK costs more than its Kobalte
  did: about 113 KB gzip against 51 KB ([[#With Kobalte gone]]).
- **It is a beta.** Both packages are pinned exactly, and each new beta waits
  out the three-day release delay unless the owner says otherwise.
- **What it does well is worth having.** The top layer fixed a defect
  Kobalte's portal causes, the focus goes back with no trigger, and the palette
  owns less keyboard code. These hold for any popup in a `showModal()` dialog.

### The Kobalte baseline

The move ends with `cire/host` measured the same way, with Kobalte gone
([[#With Kobalte gone]]).

| | gzip, estimated |
|---|---:|
| Kobalte and its dependencies: `@kobalte/core` 31423, `@solid-primitives/*` 11640, `@floating-ui/*` 6875, `@kobalte/utils` 658, `@internationalized/number` 450 | about 51 KB of 489 KB |
| of that, in the first load | about 37 KB of 281 KB |

*Measured 2026-12-11 — `cire/host` built at `e5878065a` (Kobalte only, no UI
SDK), JavaScript only, gzip level 9, each output byte assigned to its source
package through the sourcemap and each chunk's gzip size scaled by that share.*

About 70 KB gzip could not be traced to a source (bundler glue), so these are
lower bounds. Only Kobalte pulls in `@solid-primitives/*`, `@floating-ui/*` and
`@internationalized/number`.

### With Kobalte gone

`cire/host` measured the same way once `@kobalte/core` left every package:

| | Kobalte baseline, `e5878065a` | Kobalte gone, this branch |
|---|---:|---:|
| Whole build, JavaScript | 489094 B | 550888 B |
| The library | Kobalte and its dependencies 51043 B | UI SDK 112680 B: `@ui-sdk/core` 102188, `@ui-sdk/solid` 10492 |
| First load, JavaScript | 281491 B, 77 chunks | 307472 B, 75 chunks |
| The library in the first load | 36954 B | 63215 B |
| Not traced to a source | 69414 B | 70106 B |

*Measured 2026-12-17 — the script below on `cire/host` built at `e5878065a`
and at `23e267993` (`refactor/shared-ui-sdk-tabs-kobalte-out`), each in a
separate worktree with `bun install --frozen-lockfile`. At `e5878065a` it
reads Kobalte as `@kobalte/core` 31419, `@solid-primitives/*` 11642,
`@floating-ui/*` 6875, `@kobalte/utils` 658 and `@internationalized/number`
451, within 4 B of each baseline figure above, so the two columns come from
one method.*

UI SDK costs `cire/host` about 62 KB gzip more than Kobalte did, about 26 KB
of it in the first load. Nearly all the growth since the baseline is that
swap: the build grew 61794 B and the library 61637 B. Most of it is
`@ui-sdk/core`, the shared engine every part runs on. What the move bought is
in [[#What the pilot found]] and [[#The decision]]; the bytes are its price.

The first load is the page's one `astro-island`: the chunks its
`component-url` and `renderer-url` name in `dist/index.html`, and every chunk
they import statically (`import … from "./x.js"` or `import "./x.js"`, not
`import()`). The entry HTML has no `<script src>` or `modulepreload` of its
own. The build uses `sourcemap: "hidden"`, which writes the maps without a
`sourceMappingURL` comment, so its JavaScript is byte for byte the shipped
build's (549789 B of JavaScript by `gzip -n`, in both). Its maps must never
reach a deploy: `scripts/guard-bundle-size.sh` refuses a `dist` that holds
one, so the build runs with `astro build` directly, never `bun run build`.

To run it again, from a worktree at the commit to measure, after
`bun install --frozen-lockfile`:

```bash
cp astro.sourcemap.config.mjs cire/host/
(cd cire/host && rm -rf dist && CLAUDECODE= bunx astro build --config astro.sourcemap.config.mjs)
bun attribute.ts cire/host/dist .
```

`astro.sourcemap.config.mjs`, beside `cire/host/astro.config.mjs`:

```js
import base from "./astro.config.mjs";

export default {
  ...base,
  vite: { ...base.vite, build: { ...base.vite?.build, sourcemap: "hidden" } },
};
```

`attribute.ts` gzips each `dist/_astro/*.js` at level 9, splits its bytes
between source packages through its map (bytes with no source, and a chunk
with no map, count as untraced), and scales the chunk's gzip size by each
package's share:

```ts
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { gzipSync } from "node:zlib";

const [distArg, repoArg] = process.argv.slice(2);
if (!distArg || !repoArg) throw new Error("usage: bun attribute.ts <app>/dist <repo root>");
const dist = resolve(distArg);
const repo = resolve(repoArg);
const astro = join(dist, "_astro");

const B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
function* segments(line: string) {
  const out: number[] = [];
  let value = 0;
  let shift = 0;
  for (const ch of line) {
    if (ch === ",") {
      yield out.splice(0);
      continue;
    }
    const digit = B64.indexOf(ch);
    value += (digit & 31) << shift;
    if (digit & 32) {
      shift += 5;
      continue;
    }
    out.push(value & 1 ? -(value >>> 1) : value >>> 1);
    value = 0;
    shift = 0;
  }
  if (out.length) yield out;
}

function packageOf(source: string, mapDir: string): string {
  const path = resolve(mapDir, source);
  const at = path.lastIndexOf("/node_modules/");
  if (at >= 0) {
    const parts = path.slice(at + 14).split("/");
    return parts[0]!.startsWith("@") ? `${parts[0]}/${parts[1]}` : parts[0]!;
  }
  const inRepo = relative(repo, path);
  if (!inRepo.startsWith("..") && !source.includes("\0")) return inRepo.split("/").slice(0, 2).join("/");
  return "(virtual)";
}

function attribute(file: string): Map<string, number> {
  const code = readFileSync(file, "utf8");
  if (!existsSync(`${file}.map`)) return new Map([["(no map)", Buffer.byteLength(code)]]);
  const map = JSON.parse(readFileSync(`${file}.map`, "utf8"));
  const mapDir = resolve(dirname(file), map.sourceRoot ?? "");
  const owners: string[] = map.sources.map((s: string) => packageOf(s, mapDir));
  const bytes = new Map<string, number>();
  const add = (key: string, text: string) =>
    bytes.set(key, (bytes.get(key) ?? 0) + Buffer.byteLength(text));
  const lines = code.split("\n");
  const mapped: string[] = map.mappings.split(";");
  let col = 0;
  let src = 0;
  lines.forEach((text, i) => {
    if (i < lines.length - 1) add("(unmapped)", "\n");
    col = 0;
    const spans: [number, string][] = [];
    for (const seg of segments(mapped[i] ?? "")) {
      col += seg[0]!;
      if (seg.length >= 4) {
        src += seg[1]!;
        spans.push([col, owners[src]!]);
      } else spans.push([col, "(unmapped)"]);
    }
    let from = 0;
    let owner = "(unmapped)";
    for (const [start, next] of spans) {
      add(owner, text.slice(from, start));
      from = start;
      owner = next;
    }
    add(owner, text.slice(from));
  });
  return bytes;
}

function firstLoad(): Set<string> {
  const html = readFileSync(join(dist, "index.html"), "utf8");
  const entries = [...html.matchAll(/(?:component|renderer)-url="([^"]+)"/g)].map((m) =>
    join(dist, m[1]!),
  );
  const seen = new Set<string>();
  const walk = (file: string) => {
    if (seen.has(file)) return;
    seen.add(file);
    const code = readFileSync(file, "utf8");
    for (const m of code.matchAll(/(?:^|[;\n}])\s*(?:import|export)\s*(?:[^"'();]*?\bfrom\s*)?["']([^"']+)["']/g)) {
      const spec = m[1]!;
      walk(spec.startsWith("/") ? join(dist, spec) : resolve(dirname(file), spec));
    }
  };
  entries.forEach(walk);
  return seen;
}

const FAMILIES: [string, RegExp][] = [
  ["Kobalte and its dependencies", /^(@kobalte\/|@solid-primitives\/|@floating-ui\/|@internationalized\/number$)/],
  ["UI SDK", /^@ui-sdk\//],
];
const loaded = firstLoad();
const total = { all: 0, first: 0 };
const byPackage = new Map<string, { all: number; first: number }>();
for (const name of readdirSync(astro).filter((f) => f.endsWith(".js"))) {
  const file = join(astro, name);
  const gz = gzipSync(readFileSync(file), { level: 9 }).length;
  const isFirst = loaded.has(file);
  total.all += gz;
  if (isFirst) total.first += gz;
  const bytes = attribute(file);
  const raw = [...bytes.values()].reduce((a, b) => a + b, 0);
  for (const [pkg, n] of bytes) {
    const share = (gz * n) / raw;
    const row = byPackage.get(pkg) ?? { all: 0, first: 0 };
    row.all += share;
    if (isFirst) row.first += share;
    byPackage.set(pkg, row);
  }
}
const round = (n: number) => Math.round(n);
console.log(`total JS gzip -9: ${total.all} B; first load: ${total.first} B in ${loaded.size} chunks`);
for (const [label, re] of FAMILIES) {
  const rows = [...byPackage].filter(([pkg]) => re.test(pkg));
  const sum = rows.reduce((a, [, r]) => ({ all: a.all + r.all, first: a.first + r.first }), { all: 0, first: 0 });
  console.log(`${label}: ${round(sum.all)} B, first load ${round(sum.first)} B`);
  for (const [pkg, r] of rows.sort((a, b) => b[1].all - a[1].all))
    console.log(`  ${pkg} ${round(r.all)} (first load ${round(r.first)})`);
}
console.log("top packages:");
for (const [pkg, r] of [...byPackage].sort((a, b) => b[1].all - a[1].all).slice(0, 15))
  console.log(`  ${pkg} ${round(r.all)} (first load ${round(r.first)})`);
```
