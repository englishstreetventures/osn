---
"@cire/host": patch
---

The portal reads the wedding list when a wedding's live connection first opens, each time it reopens, and when it gives up. A helper's run sheet is read again on a first open and a give-up too. A return to the tab with a wedding open waits up to a second for the connection, whose read is then the only one, and reads the list itself if none has opened. A connection that cannot open costs at most one read a minute, however many weddings are opened. That read, and the retry of one that failed or was never answered, waits while the tab is hidden.
