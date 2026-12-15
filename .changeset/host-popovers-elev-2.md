---
"@cire/host": patch
"@cire/ui": patch
---

The guest editor's cut-short event name and an RSVP's dietary picker draw `PopoverContent` on its accent look, so every popover the host portal draws casts `--elev-2` with the inner lip, not `shadow-md`. Both set `text-ui-sm wrap-break-word` themselves, so their text size and wrapping do not change. `@shared/ui`'s default look is unchanged, and so are Pulse and Musubi.
