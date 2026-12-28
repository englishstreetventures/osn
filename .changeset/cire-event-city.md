---
"@cire/places": minor
"@cire/db": minor
"@cire/api": minor
"@cire/host": minor
"@cire/ui": minor
"@tools/e2e": patch
---

A Cire event can hold the city it is in and that city's country (`place` on each event, `City` and `Country` in the events sheet and the event exports), both or neither. The host finds the city by typing in the event's form, from a list the portal serves itself; a new event takes the city's time zone, and a saved one keeps its own. Guests are not sent either.

`@cire/places` gains the country names both the API and the portal read, and a list of towns with its search. `@cire/ui`'s `Combobox` gains `chosenOnly`, which takes only a value the caller's `meantBy` names. It also tells `onChange` how the value changed, and draws no panel when it has no row and `empty` is blank.
