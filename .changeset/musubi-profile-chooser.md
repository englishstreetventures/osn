---
"@osn/api": minor
"@osn/client": minor
"@musubi/social": minor
"@tools/e2e": patch
---

Signing in to an app with several profiles asks which one to use. `/authorize` lists the profiles, with the main one marked and, when the app is already on for two or more, "Show other profiles" for the rest; Continue goes straight to the app when it needs no consent. `GET /authorize/context` answers with `mainProfileId`, `chooseProfile` and `readyProfileIds`, and `POST /authorize/decision` takes `consentShown` and refuses with `consent_required` when a consent screen is needed after all. Settings' Connected apps lists each profile's apps under that profile.
