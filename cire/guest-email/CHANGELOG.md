# @cire/guest-email

## 0.0.4

### Patch Changes

- 7434743: Delete prose comments, as `landmines-style/no-comments` requires. One-line `// WARNING:` and `// DEFER:` comments, TSDoc on exports and the `@license` header stay. No code changes.

## 0.0.3

### Patch Changes

- 7383fc6: Every `@cire/*` package and four `@tools/*` packages now have a `version` field and a `CHANGELOG.md`, rebuilt from the 869 changesets that sat unreleased in `.changeset/` because these packages had no version. `changeset version` now writes their changelogs and deletes their changesets.

## 0.0.2

### Patch Changes

- Tests only: 20 test cases that another test in the repository already checks are gone from seven small cire packages. Each remaining cover was seen failing with the deleted case's behaviour broken. `@cire/landing`'s mutation run now completes: its Stryker-only Vitest config lets the sandbox read `@cire/ui`.

## 0.0.1

### Patch Changes

- Guests can have an email address, each tagged with who supplied it and the consent behind it, and stored trimmed, lower-cased and in printable ASCII only, so one mailbox has one stored form. On the invite, the member a household says is answering can add, change or remove their own address after ticking a consent box, and the save button says what is missing until both are there; removing or replacing an address the hosts added puts it on the wedding's suppression list, which only that seat can clear, while removing an address the guest typed themselves withdraws it for that seat alone, and the hosts are warned before they put it back there. In the organiser portal, owners and editors add or change addresses in the guest editor or a spreadsheet's optional `Guest Email` column, and applying such a change asks them to confirm each guest agreed and to pass on the guest privacy notice; an apply whose addresses, or the guests' withdrawals among them, differ from what its preview showed is refused for a fresh preview. A host cannot change an address a guest gave themselves, only remove it; a spreadsheet or revert never touches one, and a revert never restores an address a guest withdrew. The guest list shows each address, who added it and any opt-out. Migration `20261026144244_guest_emails` adds the columns and the `email_suppressions` table, which the yearly guest-data sweep and the wedding purge delete with the rest. Both privacy notices describe the new data. No email is sent yet. cire/infra's tests rerun when `@cire/guest-email` changes, as they do for cire-api's other workspace sources.
