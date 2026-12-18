---
"@cire/host": minor
"@tools/e2e": patch
"@cire/api": patch
---

Cire seating gains a Floor view beside List in the host portal: the plan on screen drawn as a room, read-only. Tables sit at their stored places, or where an automatic layout finds room; each chair shows its guest's reply, first names show on hover or selection, and a panel under the room lists the chosen table's chairs in words. Spacing problems (overlaps, anything past the wall and, in a room with real sizes, walkways under 1 m) are listed in words. List and Floor swap through a view transition that keeps the parts both views share in place, and every control in the view clears the stuck view bar when it takes focus. The E2E seed gains a second plan in a real-size room, and the seating flow checks the floor.
