---
"@zap/api": patch
---

When two erasures of one account overlap, only the call whose batch writes the `zap_account_purges` row answers `alreadyProcessed: false` and counts `ok` on `zap.account.erased`; the other answers `alreadyProcessed: true` and counts `repeat`. A first erasure reads what it kept from that row's insert and reads the ledger once, before its batch.
