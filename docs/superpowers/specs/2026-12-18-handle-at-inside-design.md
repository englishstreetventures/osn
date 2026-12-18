# Handle fields: the "@" inside the box — design

Issue: englishstreetventures/osn#2914 · Approved by the owner 2026-12-18 · Size: a small change, two pull requests

## Intent

Every handle field shows its "@" inside the field's own border, right against the typed text, so `@flora212` reads as one word. The "@" is muted (the placeholder colour) while the field is empty and takes the full text colour once it holds a character. The owner's sketch: an empty field with a grey "@" at the left padding, and a filled field reading `@flora212` in one ink.

## Goals

- Both `UsernameInput` components draw the "@" inside the box: `shared/ui/src/ui/username-input.tsx` (Register, CreateProfileForm, musubi's DeleteAccountPage) and `cire/ui/src/username-input.tsx` (cire host's add-host combobox, `HostsPanel.tsx`).
- The box keeps every surface's own shape: the corner is the `rounded-ui-field` token (`shared/ui/src/ui/control.ts`, `GROUND_TAIL` and `INK_TAIL`), so a rounded rectangle on one surface and a pill on another need no code of their own.
- The "@" is muted while the input is empty and in text colour otherwise, with a short colour fade.

## Non-goals

- Merging the two components. The cire one keeps its raw-input-props API for the combobox (its docblock says why).
- Changing any call site, the availability status lines, or the value contract.

## Anti-goals

- A "@" that becomes part of the value, or that a screen reader announces.
- A gap between "@" and the text that depends on the font's "@" width.
- A field that loses its focus ring, invalid border, disabled look or size when the box moves to the wrapper.

## Approaches

1. **Wrapper is the box (picked).** The wrapper takes the control classes (size, fill, edge, `rounded-ui-field` corner, the invalid and disabled looks). Inside it sit the "@" and a borderless, transparent `<input>` with no gap. The focus ring moves to the wrapper and shows while the input inside has visible focus. The "@" and the text share one baseline and one font, so they read as one word on every surface.
2. **Overlay on `<Input>`.** Keep `<Input>` as the box, lay the "@" over its left padding and widen that padding. A smaller change, but the padding has to match the "@" width in each surface's font, and the gap drifts wherever they differ. Rejected for that.

Owner's choice: approach 1 ("Approve (Recommended)", 2026-12-18).

## What is decided

- The "@" colour comes from CSS only: the placeholder colour while `input:placeholder-shown`, the control's text colour otherwise. The component supplies `placeholder=" "` when the caller passes none, so `:placeholder-shown` tracks emptiness; a caller's placeholder (cire's `"alice"`) still shows. This covers autofill and the uncontrolled path the cire combobox can take.
- The fade uses the control's fast duration and ease-out tokens (`--ui-dur-fast`, `--ui-ease-out`, as `INK_TAIL` already does), and none under `prefers-reduced-motion`.
- On the `ink` fill the muted "@" uses that fill's placeholder mix, so it reads the same as the placeholder beside it.
- Clicking the "@" focuses the input. The "@" stays `aria-hidden`, and the value callers receive never contains it.
- `size`, `fill` and `face` still reach the box they name. `aria-invalid` on the input still draws the danger edge, now on the wrapper.
- One pull request per component, stacked: `@shared/ui` first, then `@cire/ui`. No feature pull request: no call site changes.

## Left to the builder

- How the wrapper takes the control classes: a parameter on `composeControl` or a sibling helper in `control.ts`, as long as `Input`'s own output does not change.
- The exact variants for focus, invalid and disabled on the wrapper (`has-[...]` against the inner input).
- The lab story states and the real-Chromium test (computed colour empty vs filled, on a rounded and a pill corner).
