---
"@cire/host": patch
"@cire/landing": patch
"@cire/ui": minor
"@cire/waves": minor
---

Parts of the Cire host portal and the marketing site that the setup pages also need now stand on their own: the search for an OSN handle, the question before adding an owner, the words for a refused add, and what each plan holds. Every screen looks as it did. In the Hosts panel, pressing Enter soon after typing a handle no longer opens the list of suggestions again.

`@cire/ui/plans` holds each plan's name, guest limit and what it adds, with no price. `GildedWave` in `@cire/waves/gilded` takes `onSwap`, called in the turn its frame shows or hides, and `pressedX`, where its button was pressed, for a wave that starts some time after the press. With `fromBehind` the wave leaves from behind that button: its gold gathers round the button's outline, then runs out from there as folds of cloth, and `folds` says how strong they are.
