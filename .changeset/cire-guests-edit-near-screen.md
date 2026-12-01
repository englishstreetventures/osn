---
"@cire/host": patch
"@cire/ui": patch
---

The guest editor opens quickly however many households it holds, and "Fix N errors" takes the host to the error

- **Edit draws near the screen**: the editor draws only the household cards near the screen, as the households list does (`lib/window-list.ts`). On 300 households it draws 4 cards and 628 elements at the top of the page, where it drew all 300 cards. A card that gains or loses a guest grows or shrinks at its foot with the page still; Undo, Discard or "Reload and keep my edits" putting a household back above leaves the card being read where it was; a deleted card is closed over by the next. As the panel crosses its narrow line the card being read stays where it was on every frame, and so does the household being read on Households, which drew no household at the reader's place for one frame. The card holding focus stays drawn with its neighbours, so Tab and Shift+Tab walk every card, and a card whose cut-short event name is open in the popover stays drawn too. A card drawn again keeps its table's sideways scroll. Print draws every card. A hidden line names the cards drawn and the total. The browser's find in page no longer finds a card that is not drawn.
- **Add household** puts focus on the new card's name on screen, between the stack and the save bar, however far down the list it lands.
- **"Fix N errors"** in the save bar is a button when an error sits on a card: it takes focus to the first error in list order, drawing its card and bringing the field on screen. When every error is on an event, the line stays words alone. The button wears `@cire/ui`'s `proseLinkClass`, which gains a `danger` tone (the error ink): underlined 2px off the words, regular weight, and the 2px focus ring at a 2px offset.
