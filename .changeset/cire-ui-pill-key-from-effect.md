---
"@cire/ui": patch
---

The sliding pill takes the chosen item's key from the effect that watches it, not by reading it again while it measures, so Solid's dev build no longer reports an untracked read each time a pill is placed.
