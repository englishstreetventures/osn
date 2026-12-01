---
"@cire/api": patch
"@cire/infra": patch
---

The email that tells a wedding's remaining owners an account erasure took their payout account's holder now reaches each owner once per wedding and account, even after a D1 restore puts the holder's seat back, for the 31 days its mark lasts. Before sending, cire-api reads a mark in its deletion-record bucket (`owner-notices/payout-holder-erased/<SHA-256 of the wedding and account ids>.json`) and mails only the owners it does not hold; after the send it writes the mark with the two ids, the time, a fixed kind, a random salt and a salted SHA-256 digest of each owner a copy went to. So an owner a restore seats again, whom the first email never reached, is told by the next call. A mark that cannot be read lets the email go; one that cannot be written costs at most one more email each after a restore; neither changes the erasure, its record or its answer. No log line or span of the notice or its mark names an id, the wedding's included. The bucket's existing rule deletes each mark 31 days after its last write. The cire stack's tests check that the rule covers the marks' prefix as well as the records'.
