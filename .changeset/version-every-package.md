---
"@cire/api": patch
"@cire/build-tools": patch
"@cire/db": patch
"@cire/dietary": patch
"@cire/envelope": patch
"@cire/guest-email": patch
"@cire/host": patch
"@cire/infra": patch
"@cire/invite-designs": patch
"@cire/invites": patch
"@cire/landing": patch
"@cire/theme": patch
"@cire/ui": patch
"@cire/vendor": patch
"@cire/waves": patch
"@tools/e2e": patch
"@tools/oxlint-house": patch
"@tools/pr-metrics": patch
"@tools/stryker": patch
---


Every `@cire/*` package and four `@tools/*` packages now have a `version` field and a `CHANGELOG.md`, rebuilt from the 869 changesets that sat unreleased in `.changeset/` because these packages had no version. `changeset version` now writes their changelogs and deletes their changesets.
