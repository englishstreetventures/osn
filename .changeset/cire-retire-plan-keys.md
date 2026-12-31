---
"@cire/api": patch
"@cire/db": patch
"@cire/host": patch
---

A migration deletes the entitlement rows the plan tiers replaced (`vendors`, `registry`, `capacity_500`, `capacity_1000`, `ai`). The wedding list's `entitlements` names `premium_templates` alone, the guest limit's 402 drops its `entitlement` field, and the portal reads a wedding listed with no tier as Ivory.
