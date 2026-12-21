---
"@zap/api": minor
"@zap/infra": minor
---

Bind Cloudflare Workers native rate-limit tiers (`RL_ZAP_IP_*` and `RL_ZAP_USER_*`) and apply per-IP and per-user rate limits across all `/chats*` routes with fail-closed boot checks on deployed tiers.
