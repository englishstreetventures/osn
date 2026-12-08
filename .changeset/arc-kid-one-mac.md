---
"@shared/crypto": minor
"@osn/api": minor
"@shared/osn-auth-client": patch
"@shared/infra": patch
"@zap/api": patch
"@pulse/api": patch
"@cire/api": patch
"@osn/db": patch
---

osn-api's ARC key ids carry one MAC, keyed from `OSN_ARC_KID_SECRET` alone; `INTERNAL_SERVICE_SECRET` keys none. `ArcKidSecrets` holds only `kidSecret`. A deployed osn-api refuses to boot while the kid secret is unset or shorter than 32 characters, and every osn-api while it equals `INTERNAL_SERVICE_SECRET`. The secret inventory requires it on osn-api, zap-api and cire-api on both tiers. Apps still take a 4-part key id when either MAC part verifies. zap-api logs once per app build when its kid secret is too short to check a key id.
