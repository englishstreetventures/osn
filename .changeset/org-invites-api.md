---
"@osn/api": minor
---

An admin invites a member instead of adding one: the invited profile joins only when it accepts, by `POST /organisations/:handle/invite-accept`, or declines. Any member but the owner can leave, and the owner can offer the organisation to another member, which moves it only when they accept. `POST /organisations/:handle/members/:profileHandle` is gone. A pending invite stands only while its sender could still send it, so removals, demotions, leaving, changes of owner, blocks, profile deletions and erasure requests delete the invites they cover in the same batch. Invites expire after 30 days and a retention sweep deletes them. The account export gains an `organisation_invites` section, and the deletion preview counts the invites a deletion would drop (`pending_invites`).
