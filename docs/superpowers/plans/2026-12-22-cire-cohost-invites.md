# Phase 5: Cire co-host invites

Status: outline

**Goal** — A host adds anyone by handle; a person whose profile does not have Cire on gets an invite and is seated only once they accept.

**Spec** — `docs/superpowers/specs/2026-12-22-apps-per-profile-design.md` §Cire (co-host invites, who has Cire on). Part of #2778.

**Place in the order** — fifth, after phase 2 for the record. It touches Cire's host portal, so it follows phase 4.

## Scope

- osn-api: `POST /internal/app-profiles` over ARC, answering which of up to 50 profile ids have the calling app on. The app comes from the token's issuer.
- Cire: `wedding_host_invites`, unique on wedding and profile, live for 30 days, with a retention sweep. `POST …/hosts` seats a profile with Cire on and invites any other. Routes to list, accept, decline and withdraw. Accepting checks again that the invite stands, that no block exists and that its sender may still seat someone.
- The invite's email, to the account's address, which osn-api gives out through `/internal/accounts/emails`. It names the wedding and the sender's handle, and links to the host portal.
- The host portal: the invited person's invites with Accept and Decline, and the pending invites in the co-host panel with Withdraw. Signed in as another profile, the portal says which profile the invite is for. The builder is `designer`.

## Files

`osn/api/src/routes/internal-account.ts` or a sibling, its ARC scope; `cire/db` schema and migration; `cire/api/src/routes/organiser-hosts.ts` and a new invites route and service; `cire/api/src/services/osn-bridge.ts`; `cire/host/src/components/HostsPanel.tsx` and an invites view; the email template; `wiki/cire/cire-auth.md`, `wiki/shared/email.md`, the compliance pages for retention and data.

## Global Constraints

- The refusal and the invite ship together: at no commit on `main` can a host not add someone.
- Copy `organisation_invites` for lifetimes, limits and what ends an invite (`wiki/osn/identity-model.md` §Organisation Invites).
- A handle nobody holds, and one with a block either way, get the same answer as each other.
- A person is seated as `viewer`, as today.
- No step reads a production database; each migration settles the rows itself (`AGENTS.md` §Standing rules, Production data).
- Public text never names or describes a tracker finding.
- `landmines-style/no-comments` runs at `error`. Never run `bun fmt` over a package, the repository or an existing wiki page. A mock of a client returns every field of its type.

## Prove

- End to end: a host invites a profile without Cire; it signs in, accepts and holds the seat.
- An expired invite, a withdrawn one, one whose sender lost the right, and one opened as another profile.
- Limits on invites and on their emails.
