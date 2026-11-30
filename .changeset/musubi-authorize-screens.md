---
"@musubi/social": minor
"@osn/api": patch
"@osn/client": patch
---

`/authorize` is finished. Every Cancel declines the request through `POST /authorize/decline`, so a person signed out can say no from the sign-in screen and nobody is asked to sign in only to refuse. Allow reads "Allowing…" and Cancel "Cancelling…" while they wait. A request that has been used or has expired ends on one sentence, "This request has already been used or has expired.", on a card with a way to Musubi and no retry. Each screen names its browser tab. "Terms" and "Privacy" sit at the foot of every `/authorize` screen and of the rail.

osn-api's page for an `/authorize` it cannot hand over now wears Musubi's colours and type, says what went wrong without printing the error code, and is served with a policy that allows only its own inline style.
