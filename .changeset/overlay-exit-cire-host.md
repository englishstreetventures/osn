---
"@cire/host": patch
---

The checklist row's droplet popover no longer runs the `droplet-open` and `droplet-close` keyframes: its transitions already keep it drawn through `@shared/ui`'s exit hold. The palette and rail-tip comments say that Kobalte 2.1 unmounts a closing dialog or tooltip at once.
