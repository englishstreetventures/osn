---
"@cire/api": minor
"@cire/host": patch
"@cire/vendor": patch
"@musubi/infra": patch
"@musubi/social": minor
"@osn/api": minor
"@osn/client": minor
"@osn/db": minor
"@shared/observability": patch
"@tools/e2e": patch
---

An app is on for one profile, not for a whole account. osn-api keeps one record for each profile and app, `profile_apps`, and a migration fills it from the consents and app enrolments people already have. `GET /authorize` signs a person in as the one profile that has the app on. It shows the profile picker when several have it on, and for one of our own apps when none does and the account has more than one profile; `prompt=none` then answers `account_selection_required`. `GET /authorize/context` answers `linkedProfileIds`, every profile the app is on for, and the sign-in page says what the app will know for none, one, and two or more. Connected apps in Musubi lists each profile's apps, shows the profile's handle, whole and on a line of its own, on an app two profiles have on, names each Revoke by its app and profile, and revokes an app for that profile alone: `DELETE /oidc/connections/:clientId` now needs `profileId`. The data export gains `profile_apps`, and its `oidc_consents` keeps only the consents no profile has an app record for.

A person signs in to Cire as their account's main profile, with no picker. Cire's co-host search suggests main profiles, and adding a co-host by the handle of another profile answers that no such handle exists. Where a page sent a person to another of their profiles for a seat, it now asks them to write to us, says what for, and that it comes before they remove their data. When the list of weddings a host can open fails to load, Remove my Cire data says so and offers it again. The vendor portal sends a person with no organisation to Musubi's Organisations page and says to create one as their main profile. When an operator's replay after a database restore deletes a profile again, Cire hears of that profile and no other.
