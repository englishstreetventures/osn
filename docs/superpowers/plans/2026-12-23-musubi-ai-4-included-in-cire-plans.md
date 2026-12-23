# Musubi AI, build 3: AI included with Cire's plans

Status: outline

Issue: englishstreetventures/osn#3019 · Epic: englishstreetventures/osn#2770

Needs its own spec first.

**Scope:** cire-api calls `setIncluded` when a wedding is made, upgraded, refunded or given an unlock code (`tierGrantStatement`, `cire/api/src/services/tiers.ts:241`; `createForOwner`, `services/weddings.ts:171`), and repairs any wedding the call missed. The host portal shows what is left and what happens when it runs out.

**Files:** `cire/api/src/services/{tiers,weddings,unlock-codes,upgrade-settle}.ts`, `cire/host/src/`, `cire/billing/src/products.ts` for the plan descriptions.

**Global Constraints**
- Everything in phase 1's Global Constraints that names data, money or the provider key still holds.
- Every `setIncluded` sends `asOf`, the time in epoch milliseconds taken after cire-api's own change commits and before it reads the wedding's state. This build makes `asOf` required in the Worker's contract. The Worker then keeps the state read last, whichever call arrives last.
- One fixed amount for the wedding's whole life. Ivory's is small and held to three limits.
- A failed call to the Worker never blocks an upgrade or a new wedding.
- With several owners, the free limit counts against the person who made the wedding.

**Order:** after phase 2. Independent of build 2.

**Waits on the owner:** the amount for each plan, the three Ivory limits, and whether Gold's or Crimson's price changes.
