---
"@musubi/social": minor
"@osn/auth-ui": minor
"@osn/client": minor
"@shared/observability": minor
"@shared/email": patch
"@tools/lab": patch
---

The Security tab of Settings lists the account's sessions after Recovery codes. This device's row is tagged "This device" and has no Sign out; another device's Sign out acts at once on the handle its row was drawn with; "Sign out everywhere else" asks first in a confirm sheet instead of the browser's dialog. The list reads through Musubi's page cache, and a passkey added or removed on the tab reads it again.

The security-event banner gives every kind of event osn-api records a headline of its own, in plain words, links to the host's security settings (`securityHref`), and keeps on show any event an acknowledgement left. `@osn/client` lists every security-event kind (`SECURITY_EVENT_KIND_VALUES`), held equal to `@shared/observability`'s by a contract test, and `logout()` resolves whether osn-api cleared the session.

The account menu says "Sign out", and signing out says how it went in one toast. The recovery-codes notice email points at Settings, under Security.
