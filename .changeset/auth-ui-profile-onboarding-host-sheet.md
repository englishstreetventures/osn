---
"@osn/auth-ui": minor
---

`CreateProfileForm` takes an optional `successAction(profile)`, the success toast's one action. `ProfileOnboarding` takes an optional `onCreate`: given, "Create profile" calls it and the card opens no sheet of its own. The card's dismiss is an SVG cross, not a font glyph, and its buttons, `SecurityEventsBanner`'s Acknowledge, `PasskeysView`'s "Signing in somewhere new?" disclosure and `RecoveryCodesView`'s buttons are 40px tall below `md`. A sign-up raises one toast, the welcome: "Email verified" is gone.
