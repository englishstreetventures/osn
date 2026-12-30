---
"@cire/host": patch
"@cire/api": patch
"@tools/e2e": patch
---

The confirm step for re-minting a wedding's codes is now a dialog, which stays open while the codes are re-minted. The host portal says "household code" where it said "family code". Two tests no longer depend on the reader's locale or on the order they run in.
