---
"@osn/client": patch
"@musubi/social": patch
---

`createProfile` in `@osn/client/solid` lists the account's profiles again when osn-api refuses the create at the account's cap (`profile_limit_reached`), then rejects with the same error. A page whose list was read before the account reached its cap, in another tab or on another device, stops offering "Add a profile" while the create sheet is still open. Any other refusal lists nothing. Musubi's `DESIGN.md` says the refusal reads the list again.
