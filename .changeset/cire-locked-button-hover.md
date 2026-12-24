---
"@cire/ui": patch
"@tools/lab": patch
---

A locked `Button` (`aria-disabled="true"`) no longer changes under the pointer. Every variant's hover is now gated on the lock, so its ground, edge, ink, ring and underline stay as they are at rest. An unlocked button looks as it did. The lab gains a `Locked` story showing every variant locked beside unlocked.
