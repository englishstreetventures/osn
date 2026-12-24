---
"@cire/invites": minor
"@cire/ui": minor
"@cire/landing": patch
"@tools/e2e": patch
---

The guest site counts visits with Cloudflare Web Analytics until the guest switches it off, with a "Visit counts" switch in the privacy choices, and the privacy notices say so. It adds the script only on pages whose address holds nothing private, and only in a build that has a site token.
