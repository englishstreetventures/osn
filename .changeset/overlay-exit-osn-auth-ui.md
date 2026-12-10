---
"@osn/auth-ui": patch
---

The step-up sheet and the recovery-codes confirmation read their exit's length after the close has landed, and count `transition-duration` as well as `animation-duration`, so the fallback that hands the outcome over waits on the sheet's slide out, not on its entry's length. At rest the fallback now fires at 300ms; a drag's spring, or a longer exit the host sets, lengthens it, up to 2.1s.
