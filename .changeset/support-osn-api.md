---
"@osn/api": patch
---

GET /health/support says whether the Musubi support Worker reads its database, and the six-hourly run has it delete old tickets and send waiting emails. GET /health/ai and GET /health/support log the reason `defect` for a fault in osn-api's own code.
