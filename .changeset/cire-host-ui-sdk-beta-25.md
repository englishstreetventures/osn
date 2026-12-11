---
"@cire/host": patch
---

The colour picker and the command palette run on UI SDK `0.1.0-beta.25`. The colour picker's panel opens inside the event drawer on browsers without the Popover API, and one Escape closes the command palette through UI SDK's own query callback. A long query with no spaces now wraps inside the palette's "Nothing matches" line instead of running past the panel's edge.
