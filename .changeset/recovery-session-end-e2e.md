---
"@tools/e2e": patch
---

The `musubi-recovery-leave` flow gets a recovery session through an emailed link for an account of its own, leaves it without a passkey, and checks the end call, the cleared session cookie, that no `/logout` is sent, and that the cookie put back renews nothing. The recovery link budget test counts links per account, with each recovery flow recovering its own.
