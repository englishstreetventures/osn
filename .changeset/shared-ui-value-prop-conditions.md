---
"@shared/ui": patch
---

`Checkbox`, `Switch`, `RadioGroup`, `Button`, `OtpInput` and `Orb` no longer throw when a value prop is written as a condition, such as `checked={isOpen() && isMine()}`.
