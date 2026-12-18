---
"@cire/db": minor
"@cire/api": minor
"@cire/host": minor
"@tools/e2e": patch
---

Cire seating gives every seated guest a chair. One migration adds the room's shape and size to plans, kind, place, rotation and side split to tables, a chair to each seat and a table of room features, with triggers that hold one guest to a chair. Seating takes the lowest free chair or the one named; a capacity change renumbers the chairs and, once the host confirms, sends the guests past it back to Not seated. Both seating CSVs gain a Seat column, the portal and print sheet show "Seat N", and a copied plan keeps its chairs, layout and features.
