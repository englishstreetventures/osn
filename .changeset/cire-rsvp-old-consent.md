---
"@cire/api": patch
"@cire/dietary": patch
"@cire/invites": patch
"@cire/db": patch
---

RSVPs take dietary needs only under the consent wording the invite and the portal show now. `POST /api/rsvp` answers 422 to dietary needs sent with an older `consentVersion`, or none, and with an older attestation for a plus-one; the organiser's save answers 422 `dietary_attestation_outdated`. A yes or a no with no dietary needs still needs no version. Replies already stored under an older wording keep it, and their dietary needs still show.

- `@cire/api`: `dietary_consent_outdated` and the `consent_outdated` reason of `cire.rsvp.blocked` are gone. A member's dietary needs under an older version answer `consent_required`, and under none `plus_one_dietary_unavailable`, the code whose words on an older page ask for a reload.
- `@cire/api`: a consent record goes with the last thing it covers. A yes or a maybe that leaves no dietary need, and no answer the record covers, clears it, as a no does, on the guest's save and the organiser's.
- `@cire/invites`: a save refused with `consent_required` says "Your reply couldn't be saved. Please reload the page and try again."
- `@cire/dietary`: the four dietary-only wordings are gone. What each one said is kept in the data map.
- `@cire/db`: the dev seed's organiser reply names the current attestation.
