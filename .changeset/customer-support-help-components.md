---
"@cire/ui": minor
"@cire/host": patch
"@cire/invites": patch
"@cire/landing": patch
"@tools/lab": patch
"@tools/local-support": patch
---

`@cire/ui` holds the four parts that draw Help in a portal: `HelpForm`, `TicketList`, `TicketEntry` and `UnreadDot`. They take props and call back, and name no product. A failed send keeps every word, says why and gives the support address. An entry is one request, by its reference, so a caller needs no key. The message and address limits are copies of the support Worker's, and tests in `@tools/local-support` hold the two together. The guest and marketing sites leave these parts out of their stylesheets. The component lab has a story for each state. `optionalLabel`, a field's name with "(optional)" after it, is in `@cire/ui`, and the host portal takes it from there.
