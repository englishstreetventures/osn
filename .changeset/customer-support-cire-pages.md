---
"@cire/host": minor
"@cire/vendor": minor
"@cire/ui": minor
"@cire/api": minor
"@cire/infra": minor
"@cire/invites": patch
"@cire/landing": patch
"@shared/rp-auth": minor
"@tools/e2e": patch
"@tools/lab": patch
---

Hosts and vendors can ask for help inside their portals. "Help with this page" stands at the foot of each page of a wedding, and of each page of the vendor portal, and opens a form that shows what the request will carry; a notice that a plan is full leads to the same form. The Help page at `#/help` lists the person's own requests, opens one to read the answers, write again or close it, and shows a co-host nothing. The account menu carries a dot while an answer is unread. A request asked from the Help page itself names nothing it is about: `HelpForm` draws no such box where `about` is left out. A failed send keeps the text and the address and gives the support address, and so does a part of Help whose code did not load. Both portals show nothing of Help unless cire-api says support is on, which the cire stack sets on dev alone with `SUPPORT_OPEN`. `@cire/ui` holds the Help page, the avatar's dot and the store both portals use. `dev:cire` starts the vendor portal too.

Each support write to cire-api carries `expectedProfile`, the profile the page was opened for, and is refused with 401 `other_profile` when the session is another person's. `GET /api/support` adds `failed: true` where support is on and did not answer, and a portal asks again within a minute then, not 15. `AuthProvider` in `@shared/rp-auth` has `dropSession`, and drops the session in every tab of an origin once the server confirms a sign-out in one; `onSignedOutElsewhere` lets the app throw away what its own sign-out does. The account-selection flag is cleared by the tab that signs in. `@cire/ui` holds `lazyPart` and `lazyDialog` for both portals, with a `supportEmail` option. The host portal keeps room after a page's foot for a bar fixed over it, and in the guests editor that room never changes.
