# @tools/lab

A scratchpad for building a component before it has anywhere to live. Storybook's
shape — a sidebar of stories, a live preview, an args panel — in about 600 lines,
built on the stack this repo already uses (Vite, Solid, Tailwind v4) so there is
no second toolchain to keep alive.

```bash
bun run dev:lab          # https://lab.localhost
```

Like every other dev server in the repo the lab runs behind portless, so its URL
is a name rather than a port, and a worktree on a branch gets its own
(`https://my-branch.lab.localhost`). `PORTLESS=0 bun run dev:lab` puts it back on
`http://localhost:4400`. See [devloop URLs](../../wiki/conventions/devloop-urls.md).

Nothing here ships. It is a dev tool.

## The catalogue

Open **`shared/ui` → Everything** for every component `@shared/ui` exports on one
page, each with the import path to copy. That is the "what do we already have"
view. For a component's full range of variants and states, open its own group:

| Group             | Covers                                                                          |
| ----------------- | ------------------------------------------------------------------------------- |
| `shared/ui`          | Everything, one state each                                                      |
| `shared/ui/Button`   | All variants, all sizes; Inline (a link inside a sentence); Busy (every variant busy, and a timed wait); live playground |
| `shared/ui/display`  | Badge (`Badges`, `BadgeWeights`), Avatar, Card (title weight, padding steps) |
| `shared/ui/forms`    | Input, Label, Textarea, Select (every size, the ink fill, the chevron), Field (both label treatments: `PlainLabels`, `FieldPlayground`), Fieldset, Checkbox and RadioGroup (each state, drawn and native), UsernameInput, ProfileHandleInput (`ProfileHandle`), OtpInput (`Otp`, `OtpStates`, `OtpNarrow`) |
| `shared/ui/feedback` | Notice, Chip, EmptyState, Stat, Skeleton (`Skeletons`, `SkeletonGrounds`, `SkeletonInPlace`, `SkeletonPlayground`) |
| `shared/ui/data`     | Table, Meter                                                                    |
| `shared/ui/Orb`      | The nine states at 64 and 20px, the orb inside each Button variant, live playground |
| `shared/ui/overlays` | Dialog (title weight, fade with no scale, the sheet's slide), Modal, DropdownMenu (and a row's corner beside a checkbox's), Popover, InfoPopover, Tooltip, Tabs |
| `cire/ui/Button`  | Every variant at every size in cire's light and dark mapping; states; each shape claim measured from the painted button; live playground |
| `cire/ui/Card`    | The plain, accent, eyebrow and interactive cards in cire's light and dark mapping; each padding step, fill and tone, measured from the painted card |
| `cire/ui/Disclosure` | Each tone closed and open, a card disclosure holding rows, and a nested one, in cire's light and dark mapping, captioned with the marker's painted turn |
| `cire/ui/Eyebrow` | Both tones and every element it renders as, in cire's light and dark mapping, measured from the painted label |
| `cire/ui/EnquiryDetails` | What a couple sent with an enquiry, in its sunk box, in cire's light and dark mapping: `NothingChosen` (the composer before a choice), `DateAlone`, `Everything` (with an unbreakable event name) and a live playground |
| `cire/ui/FileInput` | One story per state — `Empty`, `FileChosen`, `Focused` (one theme at a time) and `Disabled` — in cire's light and dark mapping |
| `cire/ui/Handle field` | The add-host field: `@shared/ui`'s `ProfileHandleInput` in cire's light and dark mapping, one story per state — `Empty` (the "alice" placeholder beside the muted "@"; type to see it turn), `Filled`, `Invalid` and `Disabled` — at the `form` size |
| `pulse/Icon`      | The Pulse glyph set, every icon at every size                                   |
| `shared/toast`    | Tones, positions, stacking, actions/promises, overflow                          |
| `shared/sortable` | Drag feel, the shift/settle animation, grip hover/focus, multi-container        |
| `design-system/colour` | Every colour role of the token contract in use, swatches captioned with what the browser painted; the contract's obligation groups |
| `design-system/contrast` | Every pair the conformance harness checks, measured live from the pixels in the current theme |
| `design-system/type` | The type, tracking, leading and measure scales stacked and compared, contract value beside painted value |
| `design-system/shape-motion` | Radius (and why `control`, `field`, `sheet` and `menu-row` are roles), elevation, the focus ring, and durations × easings that move |
| `design-system/theming` | The same `@shared/ui` components under musubi's mapping, cire's ramp, and no mapping at all — what `@theme inline` buys |

The `design-system/*` group is the token contract (`@shared/design-tokens`,
[design tokens](../../wiki/shared/design-tokens.md)) as something to look
at rather than read. Every list in it is iterated from the contract's own exports
(`CONTRACT_COLOR_TOKENS`, `CONTRACT_SCALES`, `contrastPairs()`), and the literal
utility for each token lives in a table that is `satisfies`-checked against the
same export — Tailwind only emits a class it can see spelled out, so a runtime
`` `bg-ui-${name}` `` would render nothing. Every caption is read back from the
painted element with `getComputedStyle`, which is why the numbers change when the
theme does and why they say `unmeasured` under a headless DOM. The **light · dark**
toggle is the thing to play with here: the contrast matrix re-measures, and the
theming story's page column follows it while its cire column does not.

`shared/toast` and `shared/sortable` are benches for behaviour no test tier can see. `@shared/toast`'s
suite asserts the queue and the DOM contract; `@shared/sortable`'s asserts drop
semantics against stubbed geometry, because happy-dom computes no layout. Neither
can tell you whether a drag tracks the pointer, whether the rows shift aside to
preview the drop, or whether a toast is legible on the surface it lands on. The
lab's **light · dark** toggle matters for the toast in particular — it borrows
`@musubi/social`'s stylesheet, which is what maps the shadcn ramp onto the
`--toast-*` contract, so the toggle re-themes toasts exactly as the app does.

App-level components (`pulse/web/src/components`, `cire/invites`,
`musubi/social`) are not catalogued: they read from an API client, a router and an
auth session, and standing those up means fixtures the repo deliberately keeps
out of app source. A story for one of them belongs next to it, supplying real
context — `pulse/web/src/components/Icon.story.tsx` is the pattern, and it is
catalogued precisely because it needs none.

## Writing a story

Any file named `*.story.tsx` is picked up. The shortest one is a component:

```tsx
// tools/lab/src/stories/thing.story.tsx
export const Thing = () => <div class="rounded-xl bg-primary p-8">Hello</div>;
```

Save it and it appears in the sidebar. Every export except `meta` is read as a
story, so a helper exported from a story file will show up as one — keep helpers
unexported.

For live controls, export a `Story` object instead. Each key in `args` becomes an
input in the right-hand panel, with the editor inferred from the initial value —
`true` gives a checkbox, `12` a number box, `"#7c5cff"` a colour picker, a long
string a textarea. `controls` overrides the guess:

```tsx
import type { Story, StoryArgs } from "../lab/types.ts";

interface Args extends StoryArgs {
  label: string;
  tone: "quiet" | "loud";
  radius: number;
}

export const Playground: Story<Args> = {
  args: { label: "Continue", tone: "quiet", radius: 8 },
  controls: {
    tone: { kind: "select", options: ["quiet", "loud"] },
    radius: { kind: "range", min: 0, max: 32 },
  },
  render: (args) => <button style={{ "border-radius": `${args.radius}px` }}>{args.label}</button>,
};
```

`args` values are `string | number | boolean` — exactly what a control can edit.
Anything richer (a callback, a fixture) belongs in the story's own closure.

Optional per-file defaults:

```tsx
export const meta = { title: "shared/ui/Button", layout: "centered" as const };
```

`layout` is `centered` (default), `padded` (top-left, for layout work) or
`fullscreen` (no padding, for canvases). Without `title`, the sidebar name comes
from the file path.

`meta.headless` is the one flag with a gate behind it. `tests/stories.dom.test.tsx`
imports every story file and renders every story, so a bench that has quietly
stopped mounting fails the build instead of showing up as a sidebar error row
nobody sees. Set `headless: false` when the file cannot render outside a real
browser — a `WebGLRenderer` needs a GPU context happy-dom does not have — and
the smoke test stops at importing it:

```tsx
export const meta = { title: "lab/three", layout: "fullscreen" as const, headless: false };
```

It defaults to `true`, so a new story is gated unless its author says why it
cannot be. Opting out describes the story's dependencies, not how finished it
is.

## Where stories live

Two homes, both auto-discovered:

- `tools/lab/src/stories/**` — spikes, throwaways, anything with no home yet,
  and every UI-package component: `@shared/ui` in `stories/shared-ui/`,
  `@osn/auth-ui` in `stories/osn-auth-ui/`, `@cire/ui` in `stories/cire-ui/`,
  which also shows a `@shared/ui` component as a cire surface draws it
  (`handle-field.story.tsx`).
  Their fixtures stay out of app source there, and out of cire's mutation run.
  `wiki/conventions/component-lab.md` §Stories for auth and cire components has
  the fixture and colour rules.
- next to a real app component, anywhere in `osn/*`, `pulse/*`, `cire/*`, `zap/*`
  or `shared/*` under `src/` — for a component that exists and wants a permanent
  bench.

Adding a new workspace root means adding a line to the glob list in
`src/lab/registry.ts`; Vite resolves `import.meta.glob` at build time and cannot
see through a variable.

A co-located story is loaded by the lab and by nothing else — no app imports it,
so it never reaches a bundle. Keep it free of lab imports (a bare component
export needs none) and it stays a plain file in its own package, typechecked and
linted there like any other.

## Chrome

- **backdrop** — app / paper / ink / grid / checker. Transparency is invisible
  until something is behind it.
- **viewport** — full / phone (390) / tablet (768) / laptop (1280).
- **light · dark** — toggles `.dark`, the same class the apps use.
- **remount** — tears the story down and rebuilds it. What you want after
  editing a canvas that holds a WebGL context.
- **open** — the story on its own at `?bare`, no chrome. Also what to point a
  screenshot tool at. `?theme=dark` forces a theme, since a screenshot tool
  cannot click the toggle.
- Arrow keys step through the list. The selected story is in the URL fragment,
  so a reload keeps its place and the link can be pasted into a PR.

## three.js and canvas

`src/lab/three.tsx` carries the boilerplate that otherwise gets rewritten badly
in every spike: sizing to the parent, device-pixel ratio, a frame loop, and a
teardown that actually frees the GPU memory.

```tsx
import { ThreeCanvas } from "../lab/three.tsx";

export const Scene = () => (
  <ThreeCanvas
    setup={({ scene, camera, onFrame, onDispose }) => {
      // build once…
      onFrame(({ delta, elapsed }) => {
        // …drive per frame
      });
      onDispose(() => {
        // anything the teardown walk cannot reach from the scene
      });
    }}
  />
);
```

To drive the scene from args, build the objects once and push each arg with its
own `createEffect` — nothing is rebuilt, so dragging a slider stays smooth. See
`src/stories/three-cube.story.tsx`.

`Canvas2D` is the same deal for a plain 2D context, with the transform
pre-scaled so you work in CSS pixels.

### HTML in canvas

Three routes, one per story in `src/stories/html-in-canvas.story.tsx`:

| Want                                     | Use                     | Cost                                                                                                               |
| ---------------------------------------- | ----------------------- | ------------------------------------------------------------------------------------------------------------------ |
| DOM-authored artwork, canvas compositing | `htmlToCanvas`          | It is pixels. No interaction.                                                                                      |
| The same artwork in a 3D scene           | `htmlToTexture`         | Lights and depth-sorts; still pixels.                                                                              |
| Live, clickable DOM in 3D                | `css3d` + `CSS3DObject` | Real hit-testing, but it composites _over_ the WebGL layer — geometry cannot occlude it, and it takes no lighting. |

The first two rasterise through an SVG `foreignObject`, which has two limits
worth knowing before you blame the helper:

- **Nothing external loads.** No web fonts, no remote images, no stylesheet from
  the page. Inline it or embed it as a `data:` URI.
- **The markup is parsed as XML.** Every tag closed, every attribute quoted. One
  stray `<br>` kills the whole image.

The CSS3D story sets `innerHTML` from a template string, and the args panel
feeds that string — so anyone can type markup into a control and have it run.
That is fine here and only here: it is your own browser, on a dev-only origin
with no session and nothing worth stealing in storage, and none of it ships. Do
not copy the pattern into app code.

## Styling

`src/lab.css` imports `musubi/social/src/App.css` wholesale rather than keeping its
own copy of the design tokens. That file defines `--background`, the `.dark`
block and the `base:` variant that every `@shared/ui` class is written against, so
importing it is what makes those components render here exactly as they render
in the app. A second copy would drift within a week.

A story never imports an app stylesheet. The lab imports every story module to
build its sidebar, so a global `:root` block in one lands on every story. A
story with its own design language (a cire component, say) sets the `--ui-*`
contract inline on a wrapper; cire's mapping is `cireStyle()` in
`src/stories/cire-ui/cire-mapping.ts`, which the cire stories and
`src/stories/design-system/theming.story.tsx` share.

## Limits

Stories render in the same document as the lab chrome — no iframe. That keeps
hot reload instant and the code small, at the cost of isolation: a story that
sets global CSS or grabs `document.body` will affect the chrome around it. Use
`?bare` when that matters.
