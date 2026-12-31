---
"@tools/e2e": patch
"@cire/api": patch
"@osn/api": patch
"@pulse/api": patch
---

The `cire-soft-shapes`, `cire-window-sizes` and `guests-speed` flows wait for a recorded reply to land, by the focus it gives back, before they go on. `cire-soft-shapes` records its reply on a seeded event and reads the badge in that guest's own row. `guests-speed` times a reply that no question stops. The local API servers and the suite's stand-ins hold an idle connection for 255 seconds, up from Bun's ten, so a request that reuses one after a short pause no longer meets `ECONNRESET`.
