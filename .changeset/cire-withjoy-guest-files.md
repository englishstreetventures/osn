---
"@cire/api": minor
"@cire/host": minor
"@tools/e2e": patch
---

The guests import takes WithJoy's import template or its "Export All Guests" file as it is. The preview says what the file holds and which columns stay behind, asks which event everyone is invited to, and asks about each guest it cannot be sure of. A later export updates the same guests and undoes nothing set in Cire. Contact details, replies, tags and answers in the file are never stored.

A guest can move to another household and keep their reply, answers, seat, address, plus-one and linked account, through such a file or a revert. A move, or a guest's removal, ends the invite sessions that chose them and those in the household they leave that chose nobody. A before-image holds each guest's ID in WithJoy. A revert finds a household by its id or invite code and a guest by their id, never by name, and a guest it brings back keeps that id.

A Cire guests sheet with two households of one name keeps them apart. The change history counts guests who move.
