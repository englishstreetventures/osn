---
"@cire/api": patch
---

The deletion replay after a restore of `cire-db` now:

- sends a live account's stages to D1 as one batch, and a wedding's guarded write with its hold as another, so each subject's writes land together or not at all; one statement deletes every wedding an account's records list, so an account costs at most 33 statements;
- carries a restored guest account link's email stop to its seat before it deletes the link, as the live removal does, and clears the confirmation-ask counts that name an erased account's profiles;
- charges a dry call the reads it sends (`CIRE_REPLAY_DRY_COST`), while still sending an account too big for a live call to the operator;
- ends a `too_large` account's organiser sessions, one statement, and leaves the rest to the operator;
- keeps a guest's address the guest gave themselves at or after the restore's end, sending the guest to the operator `refused`, and clears and suppresses an organiser's newer address;
- takes only the seats and guest account links created before the restore's end, and in an account's clean-up and its clearing of wedding deleters touches only rows written before then, so what a person who erased their Cire data does after the restore stays;
- counts the route's refused bearers on `cire.deletion.replay.bearer_refusals` by `result`;
- reads its bearer from each request's `env`, and so does the operator's erasure, so each follows its secret as it is put and deleted.

The daily wedding purge logs `wedding purge held after a restore` at error level once a standing hold among the due weddings is more than 7 days old (`REPLAY_HOLD_OVERDUE_S`).
