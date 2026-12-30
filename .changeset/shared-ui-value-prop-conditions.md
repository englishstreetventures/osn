---
"@shared/ui": patch
---

`Checkbox`, `Switch`, `RadioGroup`, `Button`, `OtpInput` and `Orb` no longer throw in Solid's development build, which the dev server and tests use, when a value prop is written as a condition, such as `checked={isOpen() && isMine()}`. The production build has no such check.
