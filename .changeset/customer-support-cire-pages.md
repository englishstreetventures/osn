---
"@cire/host": minor
"@cire/vendor": minor
"@cire/ui": minor
"@cire/infra": minor
"@tools/e2e": patch
"@tools/lab": patch
---

Hosts and vendors can ask for help inside their portals. "Help with this page" stands at the foot of every page and opens a form that says what it is about; a notice that a plan is full leads to the same form. The Help page at `#/help` lists the person's own requests, opens one to read the answers, write again or close it, and shows a co-host nothing. The account menu carries a dot while an answer is unread. A request asked from the Help page itself names nothing it is about: `HelpForm` draws no such box where `about` is left out. A failed send keeps the text and the address and gives the support address. Both portals show nothing of Help unless cire-api says support is on, which the cire stack sets on dev alone with `SUPPORT_OPEN`. `@cire/ui` holds the Help page, the avatar's dot and the store both portals use. `dev:cire` starts the vendor portal too.
