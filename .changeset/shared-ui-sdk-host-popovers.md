---
"@shared/ui": minor
"@cire/host": patch
"@tools/lab": patch
---

`@shared/ui`'s `Popover` takes `modal`, and `PopoverContent` takes `variant="accent"` (cire's portal look, on the app's `--elev-2`), `padding="loose"`, `motion` (a caller's own entry, exit and corner in place of the house's), `flipAlign={false}` (keep the alignment asked for), `focusRing={false}` (no focus ring or contrast-theme outline) and `container={null}` (render where it is written, as UI SDK does). `PopoverTitle` and `PopoverDescription` join it. The panel's start/end flip is worked out each time UI SDK places it, so a prop change on an open panel can flip it. `cire/host`'s date and colour pickers, the checklist row's assign and time popovers, the rail's module card and the RSVP table's reply key move onto it from UI SDK's popover, with the same look, motion, placement and focus; `lib/droplet.ts` drops its own flip. `shadcn/no-restyle` lets a call site set `gap-*` on `PopoverContent`, whose children are the caller's. The lab shows the accent panel with a title and description under cire's mapping, in both themes.
