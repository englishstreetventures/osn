---
"@tools/e2e": patch
---

New flow `cire-guest-remove-data`: a person who is both a host and a guest, with a link and a signed-in reply on one household seat and a bystander's on another, confirms on Musubi with a passkey from the guest part and removes their guest links. It checks their link and mark are gone while the reply, the bystander's link and mark, the wedding they host, their cire session and their Musubi account stay. `CIRE_GUEST_REMOVAL_PERSON` and its client address `192.0.2.14` join the config, and `seedOsn` seeds its account, profile, session and passkey.
