# Musubi AI, alongside launch: a host connects their own AI app to Cire

Status: outline

Issue: englishstreetventures/osn#3029 · Epic: englishstreetventures/osn#2770

Needs its own spec first. The issue holds the proposal and what counts as done.

**Scope:** an MCP endpoint for Cire that an app such as Claude or ChatGPT can add by its address; sign-in and consent through Musubi, for one wedding at a time; the same reads as the browser tools of englishstreetventures/osn#2209; later, changes that wait in Cire until a person accepts them.

**Files:** `osn/api/src/services/auth/oidc.ts`, `osn/api/src/routes/auth/{oidc,well-known}.ts`, `musubi/social/src/pages/AuthorizePage.tsx`, `cire/api/src/middleware/osn-auth.ts`, and a new route or Worker in `cire/`.

**Global Constraints**
- It makes no model call and spends no allowance. It does not use `@musubi/ai`.
- The app gets no more than the host's role allows, and never a household code, an email address or a dietary answer.
- Cire never relies on the app to ask the person before a change.
- It offers the actions the command box (englishstreetventures/osn#3018) defines, not copies of them.

**A person's Claude subscription works here, and only here** (the owner asked for it on 2026-12-23). They use Cire from inside Claude, so Claude's own app makes the call on their plan. Anthropic forbids the other way round: an app may not offer Claude.ai login, hold those credentials, or send its own calls through a Free, Pro, Max or Ultra plan (https://code.claude.com/docs/en/legal-and-compliance, read 2026-12-23). "Sign in with Claude" gives an identity, not usage.

**Not in scope, but possible later:** Anthropic's Linked billing (beta) lets a person's own Claude Console organization pay for Cire's calls. It needs API credit bought there; a subscription alone cannot be linked, and the monthly API credits that come with one cannot pay (https://platform.claude.com/docs/en/manage-claude/oauth-apps/linked-billing). It would be a new payment source in `@musubi/ai`, with its own spec.

**When:** built alongside the launch, which does not wait for it (owner, 2026-12-23).

**Order:** after englishstreetventures/osn#2209, which the owner put first, and after the per-app tokens of englishstreetventures/osn#2778. Changes come after the command box.

**Waits on the owner:** sign-in through Musubi or by Cire itself; which plans get it; whether guest names may go to an app the host chose (englishstreetventures/osn#2774).
