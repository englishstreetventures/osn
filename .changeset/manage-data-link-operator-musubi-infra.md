---
"@musubi/infra": patch
---

`cireManageDataUrl` moves to `src/manage-data-links.ts`, a file that imports nothing, so the production operator script, which runs with no install, builds cire's production manage-your-data link by the same rule the dev seed uses. The seed imports it from there and writes the same SQL as before.
