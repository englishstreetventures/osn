---
"@cire/host": patch
---

The portal reads the wedding list when a wedding's live connection first opens, each time it reopens, and when it gives up. A helper's run sheet is read again on a first open and a give-up too. A return to the tab with a wedding open waits up to a second for the connection, whose read is then the only one, and reads the list itself if none has opened. A connection that cannot open costs at most one read a minute, however many weddings are opened. A list read that fails or is never answered goes again a minute later, whether the connection, a signal, a return or a move sent it. An owed read waits while the tab is hidden.
