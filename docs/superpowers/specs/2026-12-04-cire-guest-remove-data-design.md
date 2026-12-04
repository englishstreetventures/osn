# Cire guests remove their own data — design

Issue: englishstreetventures/osn#2448. Status: draft. Owner decided 2026-12-05: clear the flag on all three paths; reuse `cire_app_delete`; the preview lists wedding names. Awaiting approval of the document.

## Intent

A guest who signed in to Cire with their Musubi account can remove what Cire holds about them as a guest, keep their Musubi account, and confirm it is them. Musubi's Connected apps shows "Remove my data from Cire" to every person with a Cire connection, guests included (osn#2446). The owner's reason (2026-11-20): "guests still have their data collected via cire." Today that link opens the host screen, and a host removal keeps a guest's link to their account, so a guest who goes through it loses nothing.

## What Cire holds about a guest's account

Read from `cire/db/src/schema.ts` and `cire/api/src/services/account-erasure.ts`:

- `guest_account_links`: one row per linked seat, with `osn_account_id` and `osn_profile_id`. This is the only place a guest's account id lives.
- `rsvps.submitted_via_link`: a boolean, no id. It says the reply was sent with a Musubi sign-in matching the seat's link ("signed in as"). Once the link is gone the flag claims a sign-in nothing backs.
- The columns that name a profile (`rsvps.recorded_by_osn_profile_id`, `dietary_attested_by_osn_profile_id`, `guests.email_attested_by_osn_profile_id`) are written by hosts, and the host removal already clears them. They are not guest data.
- The RSVP answers, names and dietary notes belong to the wedding and its hosts.

## Goals

- One removal, started by the signed-in guest, that deletes every `guest_account_links` row naming their account or any profile of it, and sets `submitted_via_link` to false on every RSVP row whose `submitted_by_guest_id` is one of those linked seats. After it, no Cire row points to the account.
- The single-seat unlink (`services/account-link.ts`) and the account deletion's link delete (`services/account-erasure.ts`) also set `submitted_via_link` to false on the replies the unlinked seats sent, in the same batch as the link delete. After any of the three paths, no reply claims a sign-in that has no link behind it.
- The same step-up as the host removal: Musubi confirmation with a passkey (72-hour hold on a new one).
- The Musubi link, the portal screen and the wiki say what goes and what stays with the hosts.
- A person who is both host and guest sees two separate actions and cannot do one by mistake for the other.

## Non-goals

- Deleting RSVP answers, names or dietary notes (the wedding's records; the hosts own them).
- A new place to start for guests. Pulse is expected to become the guests' way to Cire invites; the entry may move then. This design starts from the portal screen Musubi already links to.
- A new step-up purpose, a new Musubi page, or changes in osn-api.
- A pending-deletion window or an email. The removal is at once, as the host removal is.

## Anti-goals

- A guest removal that also removes a host seat, a wedding or a vendor claim.
- A host removal that starts removing guest links without the person saying so.
- A refusal when the guest has no links (answer 200 with a count of zero, so a retry is safe).

## Approaches

1. **Extend the host removal** with a flag. Fewest routes, but one confirmation then covers two different outcomes and the screen grows modes. Rejected: it fails the "cannot do one by mistake" goal.
2. **A second removal beside the first, same step-up purpose** (chosen). Own preview and `DELETE` routes under `/api/organiser/account/`, own section on the same screen, the existing `cire_app_delete` confirmation and cookie. Cire-only change.
3. **A new step-up purpose `cire_guest_data_delete`.** Musubi's confirm page could name the exact action. Costs a purpose in osn-api (`step-up.ts`, `internal-account.ts`), the confirm page, a passkey rule and wiki pages, for a removal that is a strict subset of "Remove my Cire data". Rejected for now.

Cost of 2: a code from one confirmation can be spent on either `DELETE` within its five minutes. The person confirmed "remove my Cire data", and the guest removal is part of that, so this adds no power the confirmation lacked. The owner may prefer 3; say so at approval.

Option (b) over (a), (c): the issue asked for links; the flag is the one other thing that points at the account, and clearing it keeps the host's RSVP list from saying "signed in as" for a link that is gone.

## Design

**API** (`cire/api/src/routes/organiser-account.ts` or a sibling file, behind `osnAuth` and the per-user limiter):

- `POST /api/organiser/account/guest-removal/preview`: the weddings the account's profiles are linked on, as `{ weddingId, name, seats }`, capped as the host preview is, with a count past the cap. Reads links by account id and profile ids.
- `DELETE /api/organiser/account/guest-links`: needs the confirmed request (the `cire_removal` cookie and `code` in the body, as the host removal does). One service call deletes the links and clears the flag, one batch. Answers `{ removedLinks, clearedReplies }`, counts only. It ends no organiser session, deletes no seat, no wedding.
- The confirmation route is the existing `POST /api/organiser/account/removal/confirmation`.

**Service**: `accountErasureService` gains a `guestScope` path, not a flag on `erase`. The host and account-deletion deletions of links stay as they are. The flag clear comes first in the batch (it reads the links), then the link delete. The links go in one statement with no cap, as the account deletion's do, so this removal has no `not_finished` answer. It matches links by account id or any profile id of the account, as `account-erasure.ts` does for the account deletion. The flag clear matches on the `guest_id` of those links in the same batch, so it needs no second read. A flag a previous account set on a seat that was relinked since is also cleared: the flag has no owner id, and the seat's replies are no longer backed by the new link either.

**Portal** (`cire/host/src/components/RemoveCireData.tsx`): the screen calls both previews. Sections that apply show; one that does not is hidden. A person with only guest links sees only "Remove my data as a guest". Copy says what goes (your link between each invitation and your Musubi account, so Pulse no longer shows the invitation, and the note on replies that you were signed in) and what stays (your household's replies, names and notes, which belong to the wedding; to change those, ask the couple). The host section keeps its words and gains one line: it keeps your guest links, with a pointer to the guest section.

**Musubi**: the link's destination is unchanged. One sentence changes in `musubi/social`: the confirm page's `cire_app_delete` copy (`ConfirmRequestPage.tsx`) described the host removal alone, so it now names both removals.

**Wiki**: `wiki/osn/account-deletion.md` §Leaving one app (replace the sentence that says the screen is for hosts and keeps a guest's link), `wiki/cire/cire-auth.md` (a section "A guest removes their Cire data" next to the host one), `wiki/cire/` data map entry if one lists the link table.

## Tests

E2E first (AGENTS.md): a flow in `tools/e2e` where a guest links a seat, replies signed in, opens the screen from Musubi's link, confirms with a passkey, removes, and the artifact shows the link gone, the flag false, and the RSVP answers intact. Refusals stay as tests under `cire/api/tests/`: no confirmation cookie, wrong code, another account's links untouched (seed two accounts and assert the bystander's links and flags unchanged), a host-only account answering zero. Before code, `NEW-FEAT.md` lists every way the removal can fail, one test each, including the unlink and the account deletion clearing the flag (a bystander seat's flag untouched).

## Left to the builder

Whether the flag clear is a shared helper the three paths call; route file split, the preview's cap and wording, the exact batch order within D1's 50-query limit, which DELETE the portal runs when the person returns from Musubi with the code (a query marker on the fragment, as the host flow's `#/remove-data?code=` does), which wiki page is the data map (five pages name the table), a changeset for `@cire/api` and `@cire/host`.

## Calls I made (the owner can reverse)

- Narrowed (b): the attestation columns are host data and already cleared, so only `submitted_via_link` is added to the issue's links.
- Same step-up purpose (approach 2 over 3).
- Hide a section that does not apply, rather than show it empty.
- One phase, one PR: no stacked component work (the screen uses existing `@cire/ui` parts).

## Decided by the owner (2026-12-05)

- Clear `submitted_via_link` on all three paths: this removal, a single-seat unlink, and the account deletion.
- Same step-up purpose, `cire_app_delete`. The builder still checks `musubi/social/src/pages/ConfirmRequestPage.tsx` and adjusts its sentence if it describes only the host removal.
- The guest preview lists wedding names with seat counts.
