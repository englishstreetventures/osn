---
"@osn/client": minor
---

The organisation client drops `addMember` and gains `invite`, `listInvites`, `withdrawInvite`, `acceptInvite`, `declineInvite`, `leave` and `offerOwnership`. `listMyOrgs` answers `{ organisations, invites }`, `getOrg` carries the standing ownership offer for its owner as `offer`, `offerOwnership` answers `{ ok, offer }`, and `AccountDeletionPreview` carries `pending_invites`.
