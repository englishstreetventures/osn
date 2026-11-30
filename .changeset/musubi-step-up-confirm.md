---
"@osn/auth-ui": minor
"@musubi/social": minor
"@tools/lab": patch
---

Every step-up sheet says why it asks: `StepUpDialog`'s props now require a `reason` or a `warning` (`StepUpCause`), so a host that gives neither does not compile, and an empty `warning` leaves the `reason` as the line. In Musubi, removing a member from an organisation asks first in a confirmation sheet, "Remove {name} from {organisation}?", with a red Remove, and the organisation page's Edit, Delete and Remove each act on the organisation they opened on. The lab's step-up stories each give the sheet its line.
