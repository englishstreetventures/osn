---
"@cire/host": minor
"@cire/api": minor
"@cire/invites": patch
"@cire/landing": patch
"@cire/vendor": patch
"@cire/ui": patch
"@tools/e2e": patch
---

The host portal's module rail names the plan on each locked row and counts what needs the host on the Guests, Checklist and Vendors rows. The replies, tasks and vendors each come from one shared read, and the replies stay live while the tab is in front. cire-api's `GET …/rsvps` now has its own per-user read limit of sixty a minute, apart from the export allowance. The other cire apps, and `@cire/ui`'s test stylesheet, gain the `--dur-count` motion token.
