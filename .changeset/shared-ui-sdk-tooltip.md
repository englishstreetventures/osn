---
"@shared/ui": minor
"@cire/host": patch
"@tools/e2e": patch
"@tools/lab": patch
---

`@shared/ui`'s `Tooltip` runs on UI SDK's popover instead of Kobalte's tooltip, and its label becomes a keyboard stop: a `<button>` described by the explanation, which shows its panel at once on keyboard focus and draws the house focus ring inside the label's own edge. The panel mounts only while it is open, renders into an open modal dialog, and lets Escape go on when the pointer opened it, except inside a dialog or a popover, which keep open. cire's RSVP badges, run-sheet flag and top-bar role chip gain the tab stop, and so do cire's `TipNote` badges (a household's Opened, Sent or Deactivated mark, a co-host's role), which stay on the page's one tooltip panel and take the label's classes, now exported as `tooltipLabelClass` from `@shared/ui/ui/tooltip-classes`; the end-to-end suite Tabs onto an RSVP badge; the lab's Tooltip story says so.
