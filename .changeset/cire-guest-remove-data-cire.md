---
"@cire/api": minor
"@cire/host": minor
"@cire/db": patch
---

A guest who linked a seat with Musubi can remove every link between their account and Cire's guest seats, and keep their Musubi account. "Remove my Cire data" in the organiser portal gains a guest part, drawn above the host part when the account has links: it lists each wedding by name with the number of its seats linked, sends the person to Musubi to confirm with the same `cire_app_delete` request the host removal uses, and on their return removes the links alone. Their replies, the household's names and notes, any wedding they host and their organiser sessions stay.

Two routes on cire-api, behind `osnAuth` and the host removal's per-user limiter: `POST /api/organiser/account/guest-removal/preview` (wedding names and seat counts: the signed-in profile's links before confirmation, every profile's after) and `DELETE /api/organiser/account/guest-links` (403 `confirmation_required`, 503 when osn-api is unreachable or the deletion record cannot be written, 200 `{ removedLinks, clearedReplies }`). A removal that finds links writes a `guest_links_removed` deletion record first, ids only, and discards it when another request removed the links first; the guest removal spends the confirmation, so the host part asks again.

Every path that deletes a link now clears `submitted_via_link` on the replies its seat sent, in the same batch: this removal, the unlink on the invite, and an account deletion's erasure (its account batch is 22 statements). The invite's unlink removes only the link its check matched, and writes nothing for a seat it found unlinked. A new index, `guest_account_links_profile_idx` on `osn_profile_id` (migration `20261204172104_guest_account_links_profile_idx`), lets every statement that finds an account's links by account or profile read them by index. New counter `cire.guest_removal.requests{result}`; spans `cire.guest_removal.preview`, `cire.guest_removal.remove`, `cire.account_removal.guest_plan` and `cire.accountLink.removeForAccount`.
