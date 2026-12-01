---
"@cire/api": patch
"@cire/infra": patch
---

The email that tells a wedding's remaining owners an account erasure took their payout account's holder now goes once per wedding and account, even after a D1 restore puts the holder's seat back, for the 31 days its mark lasts. Before sending, cire-api reads a mark in its deletion-record bucket (`owner-notices/payout-holder-erased/<SHA-256 of the wedding and account ids>.json`); after a send that reached every owner osn-api answered for, it writes one holding the two ids, the time and a fixed kind. A mark that cannot be read lets the email go; one that cannot be written costs at most one more email after a restore; neither changes the erasure, its record or its answer, and no log line or span of the mark names an id. The bucket's existing rule deletes each mark after 31 days. The cire stack's tests check that the rule covers the marks' prefix as well as the records'.
