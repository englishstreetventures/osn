---
"@osn/api": patch
"@cire/api": patch
"@cire/db": patch
"@tools/e2e": patch
---

Changing a Musubi account's email now reaches cire: osn-api asks cire-api to end the account's cire sessions and drop the old address from its guest links, and the next cire sign-in stores the new one. The change also deletes the account's OIDC authorization codes in flight, as signing out everywhere else does.

A retry of an email change whose change is already stored is answered with the new address at every step that could refuse it, and asks cire again.

Deleting one profile of an account ends that profile's cire sessions too, with `profile_deleted` as the `trigger` of `osn.auth.cire_session.revocations`, and so does a replay of osn-api's deletion records that deletes the profile again. The profile's guest links go to the profile the account last signed in to cire with and keep their address.

Every request that ends cire sessions is sent up to twice more when cire fails, times out or answers 5xx, and `osn.auth.cire_session.revocations` counts each profile's last answer, with `email_changed` a new `trigger`. The tries of one request carry one random `requestId`, and cire acts on one of them alone, so a cire sign-in made in between stands. A run, its profile lookup included, stops after 25 seconds and counts one `timeout`.

Neither a revoke nor a sign-in writes a guest link that already holds the address it would leave there.

A cire sign-in must begin after its profile's last revoke. cire keeps the latest time it was asked, whatever order the requests arrive in, for an hour, and a sign-in that came back to cire by then makes no session and stores no address; `cire.organiser_session.created` counts it as `revoked`.
