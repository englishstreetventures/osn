---
"@cire/ui": patch
"@cire/host": patch
"@cire/invites": patch
---

Every `Button` variant presses: while a pointer, a held Space or a held Enter holds it, it scales to 0.97 on `--dur-fast` and `--ease-out` and eases back when let go. Never while `disabled`, `aria-disabled` or `aria-busy`, and never under `prefers-reduced-motion: reduce`. Enter, which sets no `:active` in Chromium, marks the button `data-enter-press` while held and lets go on its keyup, the button's blur or the window's, so a press is never left on. A chosen `choice` or `glass` keeps its colours on `--dur-base` and presses on `--dur-fast`. The host portal's `DESIGN.md` records the press as the owner's choice, and the guest site's adds it to its motion table and its reduced-motion gates; both say whether a tap on iOS Safari shows it is unverified.
