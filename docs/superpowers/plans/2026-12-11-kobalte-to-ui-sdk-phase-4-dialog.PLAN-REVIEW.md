# Phase 4 plan review — stress-plan, run 1 (2026-12-15)

Attacker read the plan cold at `0671bf03e` (top of the phase 3 stack). 15 findings. Outcome per finding; every one is closed.

| # | Sev | Finding | Outcome |
|---|---|---|---|
| 1 | high | Sheet drag owner left open; UI SDK `"auto"` is a sheet only at `(max-width: 640px) and (pointer: coarse)` (`@ui-sdk/core` `foundation/popups/presentation.js:10-16`), `"sheet"` at every width, the house sheet below `md` with any pointer (`dialog.tsx:145-151,163-166`). `sheetDrag` reads Kobalte's context (`dialog.tsx:222-235,439-441,562-579`). | Fixed: house `sheetDrag` stays; UI SDK gets `presentation="dialog"`; the plan lists the Kobalte context reads to replace. |
| 2 | high | Plan never says where the UI SDK dialog renders; without a container UI SDK renders in place (`@ui-sdk/solid` `popup.js:32-35`, `platform.js:14-30`); `portalMount` picks by DOM order. | Fixed: wrapper passes `document.body` (Kobalte's behaviour); `portalMount` change, if any, picks by open order. |
| 3 | medium | A popup whose trigger sits in a UI SDK modal layer is kept out of its inert walk (`popup.js:285-292,738-741,877-889`), so the Review Focus 1 test may be green before any change; portalling into the translated, scrolling panel breaks `position: fixed` without the Popover API. | Fixed: test against unchanged `portalMount` first; change it only if red (Tooltip likeliest); any change gets a no-Popover-API test. |
| 4 | medium | No map from Kobalte hooks to UI SDK (`onDismissAttempt`, `initialFocus`, `finalFocus`, `onOpenChange` details, `onOpenChangeComplete`, `components/dialog/dialog.d.ts:120-185,226-245`); StepUpDialog's disabled-opener refocus would lose to UI SDK's neighbour fallback (`popup.js:530-570`; `StepUpDialog.dom.test.tsx:1201-1245`). | Fixed: plan lists every caller hook to map and the test holding each; the implementer writes the map in NEW-FEAT.md before code. |
| 5 | medium | Motion keyed on Kobalte `data-expanded`/`data-closed` (`dialog.tsx:104-114,160-170`); UI SDK writes `data-open`, `data-closed`, `data-starting-style`, `data-ending-style`. Unlisted readers: `pulse/web/tests/styles/share-sheet-motion.browser.test.tsx:49`, `shared/ui/tests/overlay-motion.browser.test.tsx:541,887`, `tools/e2e/tests/support/overlay-frames.ts:56,60-64`, `overlay-motion.look`, `otp-input`, `ui/info-popover.dom`, `dialog-default.browser.test.tsx:84`. | Fixed: listed in PR B's files; `@tools/e2e` added (changeset). |
| 6 | medium | PR A misses `pulse/web/tests/styles/rsvp-modal-scroll.browser.test.tsx:54-62`; `Modal` differs in width (`max-w-ui-sm` 30rem vs `max-w-lg` 32rem), padding, height cap (`85vh` vs `85dvh`), motion, and has no sticky header or scroll-edge fade. | Escalated: owner chose "Move, extend Modal" (2026-12-15, posted on #2804). Plan: `Modal` gains a general sticky header with scroll-edge fade and a width option; the test is added to PR A. |
| 7 | medium | `osn/auth-ui` and `tools/lab` have no `test:browser` (`osn/auth-ui/package.json:39-41`, `tools/lab/package.json:19-20`). | Fixed: gates name real scripts per package. |
| 8 | medium | Table cites nesting the product lacks: `PasskeysView`/`TotpView` are page views (`SecuritySection.tsx:81-114`); `RecoveryCodesView` closes one dialog and opens `StepUpDialog` in the same tick (`:282-283`); musubi `StepUpSheet` renders on pages. | Fixed: table and Review Focus 2 rewritten to the hand-over case (one dialog leaving while another opens). |
| 9 | low | `git grep -n '@kobalte/core/dialog'` can never print nothing (plan, wiki, lint fixture). | Fixed: scoped to `'*.ts' '*.tsx' ':!tools/oxlint'`. |
| 10 | low | Focus 4 and 6 cannot go red against Kobalte, which already refuses (`dialog.tsx:613-619,637-649`). | Fixed: named guard tests that stay green. |
| 11 | low | Toasts added while a UI SDK dialog is open land inert (`modal.js:220-229,307-321`; `shared/toast/src/Toaster.tsx:74-80`). | Fixed: wrapper passes the toaster as a persistent element; test added. |
| 12 | low | No wiki pages in Files. | Fixed: pages listed. |
| 13 | low | Wrong citations: Modal story at `overlays.story.tsx:581`; `pointer-events-auto` at `popover.tsx:83`, `tooltip.tsx:15`; 13.5 KB unsourced. | Fixed: citations corrected; the chunk constraint now reads "never loads", which needs no size. |
| 14 | low | `DiscoveryFilters` draft reset never runs (`DiscoveryFilters.tsx:84-86`; parent opens it, `routes/index.tsx:182-186,198`). | Fixed: PR A resets the draft when it opens (the evident intent of `:84-86`), with a test. |
| 15 | low | `browser-setup.ts:40` cleanup still serves `DropdownMenuContent` (`dropdown-menu.tsx:207`). | Fixed: line kept until phase 5. |

Verdict: 15 findings — 14 fixed in the plan, 0 rejected, 1 escalated and answered.

# Run 2 (2026-12-15), on the reshaped plan at a9044db02

17 findings. Every one is closed.

| # | Sev | Finding | Outcome |
|---|---|---|---|
| 1 | high | `sheetDrag`'s `dismiss()` closes before releasing its inline transform (`dialog.tsx:439-449`); UI SDK decides at that instant there is no exit (`@ui-sdk/core` `popup.js:436-447`, `presence.js:154-176,213-252`), so a dragged-away sheet vanishes. | Fixed: map row "drag-dismiss ordering" with the design and guards `dialog-drag.browser.test.tsx:292-323,528,772`. |
| 2 | high | `Modal`'s exit awaits every non-infinite animation (`modal.tsx:272-278`); a scroll-driven fade (`tokens.css:507-522`) never finishes, so a closing `Modal` with the header hangs. | Fixed: PR A filters to the document timeline (as `exit-hold.ts:59`) with a bounded wait; red-first test. |
| 3 | medium | `persistentElements` alone does not make a toast pressable: musubi and pulse toasters are not in the top layer (`pulse/web/src/app.tsx:26`, `musubi/social/src/App.tsx:129-136`); the named case closes the sheet straight after. | Escalated: owner "Keep look, keep announced". Review Focus 7 now checks announcement with the dialog left open; look unchanged. |
| 4 | medium | `DialogHeader` code finds its panel by `[role="dialog"]` (`dialog.tsx:706`), `Modal`'s `<dialog>` has no role; fade band fixed to `--color-ui-surface`; importing `dialog.tsx` pulls Kobalte into cire apps. | Fixed: Kobalte-free header module, `dialog, [role="dialog"]`, band follows surface, no import of `dialog.tsx`. |
| 5 | medium | Plan misread `rsvp-modal-scroll` (it asserts no fade after the list scrolls); one header must serve a panel scroller and a `frame` list scroller. | Fixed: header design stated; RsvpModal on `frame`, header not following the list; test named as guard. |
| 6 | medium | Width and height need no prop (`base:` zero specificity, `tokens.css:66`); cire/invites and cire/landing have 36 B and 0 B headroom. | Fixed: width/height by `class`; header in its own module; budget lines set to measured (owner's standing bundle rule). |
| 7 | medium | No test pins `Modal`'s defaults; PR A skips `cire/invites` `test:browser`. | Fixed: defaults-pinning test first; `cire/invites` added to gates. |
| 8 | medium | Escape closes `Modal` at once with no exit; entry changes 120 ms zoom → 350 ms rise. | Escalated: owner "Animate Escape, take entry". PR A handles `cancel` for every `Modal`. |
| 9 | medium | `osn/auth-ui/tests/helpers/motion.ts` and `src/sheet-exit.ts` are Kobalte-exit glue; fake-timer steps mis-time under UI SDK. | Fixed: both listed; helper rewritten; browser-tier hand-over test with disabled opener in `shared/ui`. |
| 10 | medium-low | `@starting-style` sheet entry may be cut short by UI SDK finishing transitions on the entering element (`presence.js:42-90`). | Fixed: map row keys entry on `data-[starting-style]`; guards named. |
| 11 | medium-low | `ShellDialogs.tsx:99-109` and `ShellDialogSet.tsx:15,23` thread `onCloseAutoFocus` and are missing. | Fixed: listed; map row; Review Focus 5 cites them. |
| 12 | low | Container choice moves nested popups (inherited container, `@ui-sdk/solid` `popup.js:25-42`); container belongs on the root. | Fixed: `container` on the root; Review Focus 1 checks where panels land. |
| 13 | low | DiscoveryFilters has no `<form>`; no `method="dialog"`; RsvpModal must drop Kobalte parts; Modal renders in place inside a `Card`. | Fixed: table corrected; PR A states each. |
| 14 | low | UI SDK line citations pointed at `@ui-sdk/solid` instead of `@ui-sdk/core`; Architecture line contradicted the portal step. | Fixed. |
| 15 | low | New test path did not mirror `src/explore/`; no changesets in PR A; no e2e gate in PR A. | Fixed. |
| 16 | low | `presentation="dialog"` is UI SDK's default; the sheet chunk is still emitted. | Fixed: constraint reworded; totals note the emitted chunk. |
| 17 | low | Five caller tests unlisted. | Fixed: listed. |

Verdict: 17 findings — 15 fixed in the plan, 0 rejected, 2 escalated and answered (posted on #2804, comment 7723298393).

# Run 3 (2026-12-15), on run 2's additions (a9044db02..6755caad2)

13 findings. Every one is closed: 13 fixed in the plan, 0 rejected, 0 escalated.

| # | Sev | Finding | Outcome |
|---|---|---|---|
| 1 | high | PR A's E2E gate goes red: `tools/e2e/tests/support/pulse-menus.ts:83,88` holds `[role="dialog"]` and the `ui-enter` 96% zoom. | Fixed: file in PR A, rewritten to `Modal`'s `dialog` and rise; `@tools/e2e` changeset and `tools/e2e` test gate in PR A. |
| 2 | medium | `cire/invites` tests expect Escape to close at once (`AnimatedModal`, `ConsentPreferences`, `EventSheet` browser tests). | Fixed: listed; they wait for the close; `@cire/invites` changeset. |
| 3 | medium | Chromium's close-watcher activation rule makes `cancel` uncancellable after an Escape without a click; double `onClose`. | Fixed by design: `Modal` handles the Escape `keydown`, `preventDefault`s it, asks the caller with a synthetic cancellable `cancel`, then calls `onClose`; the controlled `open` drives the existing exit; `onClose` once per close; tests open both by click and without one. The owner's "Animate Escape" then holds without a browser limit. |
| 4 | medium | Composition with a caller's `onCancel` unspecified; `ConsentBanner`'s refusal could be undone. | Fixed: synthetic `cancel` and `closedby="none"` honoured; `Modal` never replaces a caller's `onCancel`; refusal test. |
| 5 | medium | Drag-dismiss: starting the slide before the store closes is not held (`presence.js:153-154`). | Fixed: release in the same synchronous turn, UI SDK starts the slide, hold restored on refusal; parent `open` intercepted; new guard test. |
| 6 | low-medium | `DiscoveryFilters` also uses `dialog.tsx` parts. | Fixed: both callers drop every `dialog.tsx` part. |
| 7 | low | Bounded wait unstated; existing floors (600 ms test, cire `--motion-scale`). | Fixed: bound = kept animations' `endTime` + margin; timeline filter only. |
| 8 | low | Header module plumbing: `exports` entry, scroll padding, surface-following band and fill, drag handle attributes. | Fixed: each named; only the measuring `onSettled` moves. |
| 9 | low | How the wrapper finds the toaster. | Fixed: `persistentElements={[".ui-toaster"]}`. |
| 10 | low | PR A changesets short. | Fixed. |
| 11 | low | Draft reset races geolocation. | Fixed: per-open token; `geoBusy`/`geoError` reset. |
| 12 | low | `RsvpModal` exit only on Escape (mounted under `<Show>`). | Fixed: local `open` signal, every path animates out. |
| 13 | low | Escape closed a busy caller's `Modal` anyway (`UnlockCodeDialog`, `LeaveWedding`). | Fixed by the run-3 Escape design: `onClose` is a request; the controlled `open` decides. |

Run 3 changed the Escape step's design, not the plan's shape (same PRs, same files plus the ones listed). No run 4: the PR A builder runs `new-feat`, whose own stress-plan (complexity 5, attacker always) reads this design cold before code.

Verdict across runs: 45 findings — 42 fixed, 0 rejected, 3 escalated and answered.
