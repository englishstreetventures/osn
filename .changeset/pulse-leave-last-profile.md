---
"@pulse/api": patch
"@pulse/db": patch
"@pulse/web": patch
---

Pulse: one profile's leave no longer closes the account's Pulse enrolment at osn-api or drops the account's onboarding while another profile of the account still uses Pulse. Only the account's last profile to leave asks `left`, and only its hard delete removes the onboarding row. A leave records its profile's account mapping; a profile Pulse maps while the last ask is `left` asks `joined`; a `left` ask still standing at the last leave's hard delete becomes a `joined` ask when another profile uses Pulse. The web onboarding flag now holds the profile id it was set for.
