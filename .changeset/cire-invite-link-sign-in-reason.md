---
"@cire/invites": patch
"@shared/rp-auth": patch
---

The invitation's "Link your musubi account" box now tells a signed-out guest why
a sign-in at musubi did not happen (cancelled or failed), and takes `auth_error`
out of the address so it does not travel with a copied link.
