# ProfileHandleInput: one "@" field for every handle and handle search — design

Issue: englishstreetventures/osn#2930 · Follows #2914 (approved 2026-12-18) · Owner decisions 2026-12-21 · Size: three stacked pull requests

## Intent

One `@shared/ui` primitive, `ProfileHandleInput`, draws a text field with its "@" inside the box, right against the typed text: muted (the fill's placeholder colour) while the field is empty and in the text colour once it holds a character, with a short colour fade. Every field that shows an "@" uses it: `@shared/ui`'s `UsernameInput`, cire host's add-host field, and Musubi's two search fields (the rail's `GlobalSearch` and `/search`). Each surface styles it through `size`, `fill`, `face`, `class` and its own tokens.

## Goals

- `ProfileHandleInput` in `shared/ui/src/ui/profile-handle-input.tsx`, exported as `@shared/ui/ui/profile-handle-input`. Its props are `InputProps`: `size`, `fill`, `face` and `class` reach the box; every other prop (`ref`, `id`, `role`, `aria-*`, handlers, `value`, `placeholder`, `disabled`) lands on the `<input>`. It holds the only copy of the muted and ink classes, the fade and the press-to-focus handler.
- `@shared/ui`'s `UsernameInput` renders `ProfileHandleInput` and keeps its controlled `value` and `onInput`, its `status` lines and its exported types.
- Cire's add-host field (`cire/host/src/components/HostsPanel.tsx`) renders `ProfileHandleInput`; `@cire/ui`'s `UsernameInput` is deleted, with its export.
- Musubi's `GlobalSearch` and `SearchPage` render `ProfileHandleInput`; both placeholders read "name or handle".

## Non-goals

- Changing the look #2914 settled: corner from `rounded-ui-field`, muted then ink, fade on `--ui-dur-fast` (cire's `--dur-fast`) and `--ui-ease-out`, none under reduced motion.
- Changing `Input`, the search behaviour, the combobox keyboard handling or the availability status lines.
- Cire vendor's Instagram field (`cire/vendor/src/components/ListingEditor.tsx:302`): an Instagram handle with only an "@handle" placeholder.

## Anti-goals

- An "@" in the value, or one a screen reader announces.
- A second copy of the "@" classes or the press handler anywhere: `git grep -n 'function pressBox'` prints one line when the work is done.
- A field that loses its focus ring, danger edge, disabled look, height or combobox ARIA in the move.

## Decisions

- The primitive is named `ProfileHandleInput`, and all three places use it — the owner, 2026-12-21: "ProfileHandleInput should be the name and yes all three should use it".
- It lives in `@shared/ui`, styled per surface — the owner, 2026-12-21: "shared could have some primitive component which could be styled for musubi maybe".
- Musubi keeps the "@" on its search fields and moves it inside, rather than dropping it — the owner, 2026-12-21.
- Both Musubi search placeholders become "name or handle" — the owner, 2026-12-21.
- `@cire/ui`'s `UsernameInput` is deleted, not kept as a wrapper: its whole body is what `ProfileHandleInput` becomes, and a pre-launch repository keeps no shims (`AGENTS.md`, code philosophy).

## Delivery

A frontend stack (`wiki/conventions/stacked-prs.md` §Frontend), one phase per session:

1. `@shared/ui`: `ProfileHandleInput`, and `UsernameInput` built on it. Component pull request, `Part of #2930`.
2. Cire: the add-host field on `ProfileHandleInput`; `@cire/ui`'s `UsernameInput` removed. Stacked on 1, `Part of #2930`.
3. Musubi: both search fields on `ProfileHandleInput`, placeholders "name or handle". Stacked on 2, the feature pull request, `Closes #2930`.

Every pull request opens as a draft; the owner approves the stack by marking phase 3's ready.
