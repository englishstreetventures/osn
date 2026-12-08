---
"@pulse/api": patch
"@pulse/db": patch
---

pulse-api's Worker keeps both of its outbound ARC keys, the graph bridge's and the leave-app key, registered with osn-api from the requests each isolate serves. A new isolate holds each request until both keys register or 3 seconds pass; each registration runs under the starting request's `waitUntil` to its 10-second timeout; a failed one is logged and sent again on the next request; and a key that still signs is replaced after the answer. `wrangler.toml` sets `nodejs_compat_populate_process_env`, so the Worker can read `INTERNAL_SERVICE_SECRET`. Both keys share one key-life rule, and local development now also needs `NODE_ENV` other than `production`. Calls to osn-api go only to an `https:` origin, or to `http:` on `localhost`, `127.0.0.1` or `[::1]` in local development. `@pulse/db` reads its bun:sqlite path only when the layer is built, so the Worker bundle starts on workerd.
