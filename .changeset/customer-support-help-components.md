---
"@cire/ui": minor
"@cire/invites": patch
"@cire/landing": patch
"@tools/lab": patch
"@tools/local-support": patch
---

`@cire/ui` holds the four parts that draw Help in a portal: `HelpForm`, `TicketList`, `TicketEntry` and `UnreadDot`. They take props and call back, and name no product. A failed send keeps every word, says why and gives the support address. The message and address limits are copies of the support Worker's, and tests hold the two together. The guest and marketing sites leave these parts out of their stylesheets. The component lab has a story for each state.
