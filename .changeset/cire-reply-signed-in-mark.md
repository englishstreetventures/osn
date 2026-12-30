---
"@cire/api": patch
"@cire/db": patch
---

A reply shows "linked musubi" under "Answered by" only while the guest who sent it still has a Musubi account linked. Removing that guest from your guest list now takes the mark off the replies they sent for others, and a one-off migration takes it off replies whose sender has since unlinked, deleted their account or been removed. The replies themselves do not change.
