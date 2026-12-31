---
"@cire/host": patch
---

Seven more browser tests of moving panels, rows, bars and fades read each movement at set points of its own length, not by counting the frames drawn.

Where the checklist has one column, Later now moves down smoothly as the first task due soon is added above it, where it first jumped by the space between the two. When the last of those tasks goes, that space closes smoothly too.

On a slow device, a row added to the budget or the checklist no longer shows at its full height for one frame before it opens.
