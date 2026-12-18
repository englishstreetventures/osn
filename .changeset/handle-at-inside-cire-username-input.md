---
"@cire/ui": patch
"@cire/host": patch
"@tools/lab": patch
---

UsernameInput shows its @ inside the field, muted until the person types. Its wrapper is now the field's box, so the add-host handle field reads `@flora212` as one word at the form field's 34px height and 14px corner, and the box carries the focus ring, the danger edge and the disabled look. `class`, `size`, `fill` and `face` reach the box; the combobox's `role`, `aria-*`, handlers and `ref` still land on the input. The lab gains a `cire/ui/UsernameInput` story: empty, filled, invalid and disabled on both ramps.
