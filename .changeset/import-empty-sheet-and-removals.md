---
"@cire/api": patch
---

A spreadsheet upload with a header and no rows is refused, and an upload that deletes an event or a household applies only when the request sends back the counts its preview showed. The preview says how many invitations go with what a change deletes. An apply or a revert commits only while its own change is still there and in the state it was read in.
