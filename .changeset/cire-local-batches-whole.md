---
"@cire/api": patch
---

On bun:sqlite (the local server and the fast tests) a batch now runs as one transaction, as it does on D1: no other request's write lands between its statements, and a statement that fails undoes the ones before it. D1 batches are unchanged.
