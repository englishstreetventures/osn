# Customer support, phase 3: Musubi, guests and signed-out people

Status: outline

**Spec:** `docs/superpowers/specs/2026-12-30-customer-support-design.md`. **After:** phase 2 merged.

## Scope

- osn-api serves the signed-in routes over `MusubiSupport`, and Musubi social shows Help in the account menu and in Settings, with the list, the ticket and the unread dot.
- Signed-out forms at `/help` on `musubi.social` and `cireweddings.com`, linked from each sign-in screen of the products they serve.
- The guest form on the invite: "Your hosts can answer questions about the wedding, such as changing your reply" first, then the button to write to us.
- An email address is required on these forms. Before sending, the form asks the person to check it.
- Turnstile, five a minute for each network address, and the day's 200, on every signed-out and guest send.
- `status()` says only whether support is on, not that the day's 200 is reached. Add a check for that, or show the support address after a refused send.
- The emailed answer, from "Cire support" or "Musubi support", with replies going to the support mailbox. Nothing in the repository sets up `support@` on either product's domain: check on each tier that a reply arrives before anyone but the owner gets an answer.
- A mistyped address: send to a mailbox that does not exist, from a real account, and record what the `send_email` binding answers. If it takes the email, either read the bounces, or label such an answer "Email accepted" and correct the spec's §Errors.
- E2E: a guest and a signed-out person each send a ticket, the owner answers, and the answer reaches the mail stand-in while the Resend stand-in refuses everything. `tools/local-support` keeps what it was given to send in memory and serves it to nobody, so it gains a way for the suite to read it, open to this machine alone.

## Files it touches

`osn/api/src/app.ts`, new `osn/api/src/routes/support.ts`; `musubi/social/src/{App.tsx,components/AccountMenu.tsx,pages/SettingsPage.tsx}` and new pages; `musubi/social/DESIGN.md`; `cire/landing/src/pages/`; `cire/invites/src/components/` and its three designs; `cire/api/src/routes/support.ts`, `middleware/turnstile.ts`; `tools/local-support/`; the way a local osn-api reaches the Worker, as phase 2 does it for cire-api: `osn/api/src/local.ts`, a new `osn/api/src/lib/local-support.ts`, `shared/dev-urls/src/app-env.ts`, the root `package.json`, and a row in `shared/infra/src/secrets/inventory.ts`, forbidden on both deployed tiers; both products' Turnstile hosts and CSP; `tools/e2e/`; `wiki/shared/{turnstile,rate-limiting}.md`, `wiki/musubi/social.md`, `wiki/cire/cire-invite-designs.md`.

## Global Constraints

- No email goes to the address when a ticket arrives. Only an answer the owner sent is emailed.
- With no Turnstile secret on a deployed tier, the signed-out and guest forms are not offered, and the support address is shown. The check fails closed. Cire's own Turnstile check is not live today (`wiki/shared/turnstile.md`), so this phase settles its secret for dev and names it for phase 5.
- A guest's ticket carries the invite page and the wedding's name, and never their name, household or code. It never shows to a host.
- The page shows the reference after sending. The reference opens nothing.
- No IP address is stored.
- Resend is never used for support email.
- Each invite design draws the form in its own look; a `designer` owns the screens.

## Place in the order

Third. It edits the invite's designs, which other work edits too: check for an open branch on them first.
