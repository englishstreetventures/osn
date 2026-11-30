---
"@tools/e2e": patch
---

`musubi-passkey` generates recovery codes on Settings' Security tab, presses Back with them unsaved, finds "Leave without saving your codes?", and checks that Cancel keeps the codes and the address; Back again and Leave runs the move to Profile with the codes gone, and Forward returns to Security, asking nothing, with ten of ten codes unused.
