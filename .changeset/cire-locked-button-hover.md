---
"@cire/ui": patch
---

A locked `Button` (`aria-disabled="true"`) no longer changes under the pointer. Every variant's hover is now gated on the lock, so its ground, edge, ink, ring and underline stay as they are at rest. An unlocked button looks as it did. The weekday headings of `AvailabilityCalendar` follow the same rule: a locked one stays as it is under the pointer.
