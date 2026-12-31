---
"@cire/host": patch
---

The portal reads the wedding list when a wedding's live connection first opens, and when it gives up. A helper's run sheet is read again then too. A connection that cannot open costs at most one read a minute, however many weddings are opened.
