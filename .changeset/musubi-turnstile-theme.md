---
"@osn/auth-ui": minor
"@musubi/social": patch
---

The sign-up and sign-in bot challenge follows the theme the host passes in `turnstileTheme` (`SignIn`, `Register`, `RecoveryLoginForm`), and draws again when it changes. Musubi passes the theme it shows: the person's choice, or the device's under System.
