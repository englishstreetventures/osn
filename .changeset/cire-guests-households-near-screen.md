---
"@cire/host": patch
---

The households list opens quickly however long it is, and the Edit view bar holds still between its two modes

- **Households draw near the screen**: the list draws only the households near the screen, in a box as tall as the whole list, through `@tanstack/solid-virtual` 3.13.55 (`lib/window-list.ts`), which adds 13,388 bytes gzip to the portal's first load. On 300 households the page holds about 900 elements in place of about 31,700, and no household jumps as the page scrolls up, as rows are measured or as the panel crosses its narrow line. The household holding focus stays drawn with its neighbours, so Tab and Shift+Tab walk the whole list, and a household whose "⋯" menu is open stays drawn too. Narrow, Deactivate's confirmation opens once the menu has given focus back to the "⋯", and closing it gives focus back to the "⋯"; it used to drop focus to the page body. Print draws every household. A hidden line names the households drawn and the total ("Showing households 1–12 of 300; scroll or Tab for more"), and a search says how many match. The browser's find in page no longer finds a household that is not drawn; the list's own search does.
- **The Edit view bar**: Add household sits left of the divider and the mode switch, first in the document as on screen, so choosing Spreadsheet import takes it away without sliding the switch, and coming back puts it back. The Events module's Edit bar shares the same mount.
