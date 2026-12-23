# Musubi AI, build 2: the plan, credits and the Musubi page

Status: outline

Issue: englishstreetventures/osn#2772 · Epic: englishstreetventures/osn#2770

Needs its own spec first.

**Scope:** a Musubi billing Worker on `@shared/billing-worker` that sells one monthly plan and credit packs; a class on `@musubi/ai`, bound by that Worker alone, over `addFunds` and `removeFunds`; the Musubi page for a person's plan, credits, usage, connected products and loans, through osn-api routes over `AiAccount`.

**Files:** `musubi/billing/`, `musubi/ai/src/entry.ts`, `musubi/infra/`, `osn/api/src/routes/`, `musubi/social/`.

**Global Constraints**
- Everything in phase 1's Global Constraints that names data, money or the provider key still holds.
- Allowance is spent before credits. It does not roll over, and credits do not reset.
- A lender sees who used a loan and how much, never what they wrote.
- The page changes a limit with `changeLimit`, never with `approve` or `lend`, which start a permission.
- Whatever exposes `removeFunds` first checks that the fund belongs to the wallet it acts for: the function takes a fund's id alone.
- The page follows Musubi's design documents, and the owner sees it rendered before it is built.

**Order:** after phase 2.

**Waits on the owner:** the plan's price and allowance, the packs, the monthly limit a person starts with (or none, left for them to fill in), and the business structure (englishstreetventures/osn#2769).
