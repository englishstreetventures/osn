---
"@shared/db-utils": minor
"@musubi/social": patch
---

`@shared/db-utils`: a new deletion-record kind, `guest_links_removed`, for a guest's removal of the links between their account and Cire's guest seats. It holds the account id and the profile ids and nothing else; the encoder refuses a name, a count or any other field.

`@musubi/social`: the confirm page's `cire_app_delete` copy names both removals that request now arms. Before: "On Cire, removing it takes every profile of this account off its weddings and signs you out of Cire. Your Musubi account stays." After: "On Cire, you then unlink your guest invitations, leave the weddings you host and sign out, or both. Your Musubi account stays."
