---
"@shared/ui": minor
"@tools/lab": patch
---

UsernameInput shows its @ inside the field, muted until the person types. Its wrapper is now the control box (`controlBoxClass`, new in `control.ts` with `controlInnerClass`), so the @ and the handle read as one word on a rounded field or a pill, and `class` now reaches that box. `Input` exports `FACE_ATTRIBUTES`; its own classes do not change. The lab's `Username` story shows empty and filled fields on the ground and ink fills, rounded and as a pill.
