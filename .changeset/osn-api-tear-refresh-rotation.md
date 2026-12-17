---
"@osn/api": patch
---

Access tokens are signed and verified with the algorithm of the configured key: ES256 for the P-256 keys production loads, EdDSA for an Ed25519 key. At startup osn-api refuses a JWT key pair whose public key does not verify a signature from its private key. Adds a tear model test of refresh-token rotation (`bun run --cwd osn/api test:tear`).
