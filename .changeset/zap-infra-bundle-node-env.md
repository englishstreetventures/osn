---
"@zap/infra": patch
---

The K10 bundle test checks that zap-api's Worker bundle carries `NODE_ENV` compiled in as `production`: no module reads `process.env.NODE_ENV`, and the osn-api origin check's `isLocalEnv` compiles to the tier test alone.
