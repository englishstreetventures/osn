---
"@tools/lab": patch
---

`shared/ui/display` adds `CardPaddings`, a bare card at each padding step captioned with what the browser painted. The Settings stand-in in `settings-bench.tsx` takes `padding="section"` as Musubi's Settings cards do, and its `phone` frame draws the phone's 12px in a window of any width, so the Settings panels' `Phone` stories show the 262px column a 320px screen gets.
