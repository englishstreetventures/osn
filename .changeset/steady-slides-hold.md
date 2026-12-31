---
"@cire/host": patch
---

Seven more browser tests of moving panels, rows, bars and fades read each movement at set points of its own length, not by counting the frames drawn.

In a narrow window, adding a task due soon to a checklist with nothing due soon now moves Later down smoothly, where it first jumped by the space between the two.
