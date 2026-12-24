---
"@cire/ui": patch
"@cire/host": patch
"@cire/vendor": patch
---

An enquiry's messages on their way are drawn as hollow message bubbles in both portals, unseen for the first 300ms, in place of the words "Loading messages…". A screen reader still finds the status. An empty thread read again keeps "No messages yet" on screen, and the vendor portal takes a failed read's alert down while it reads again. `@cire/ui` gains `LateIn`, `late-in.css` and `lib/one-wait`, which the host portal held.

A vendor with no conversation to reply in reads "No messages yet" once, not twice. The quote note's guidance sits under its box, where a phone does not cut it. The host's "Pick an enquiry" panel is the shared `EmptyState`.
