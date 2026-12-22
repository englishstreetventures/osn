---
"@shared/db-utils": patch
---

Adds the `household_code_replaced` and `household_codes_reminted` deletion records. For the kinds whose newest record alone decides, a record's key carries a tag its subject's records share: `readReplayWindow` reads the newest of each and counts the older ones with it, in at most 700 reads and 20 listings, and a store's new optional `accepted` deletes the older ones it wrote once a repeat is accepted. A replay product's `metric` gets a count. `recordKey` takes a tag.
