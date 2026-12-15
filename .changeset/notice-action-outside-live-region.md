---
"@shared/ui": minor
"@osn/auth-ui": patch
"@musubi/social": patch
"@cire/host": patch
"@cire/vendor": patch
"@shared/toast": patch
"@tools/oxlint-house": minor
"@tools/lab": patch
"@tools/e2e": patch
---

A live region holds words only. `@shared/ui`'s `Notice` takes the control its line ends with as `action`, and draws it after the words and outside the live region: with `action` passed, the `alert` role sits on the words, "Error:" included, and not on the box. The new house lint rule `house/no-control-in-live-region` refuses a button, link or field written inside a live region (`role` alert, status or log, `aria-live`, `<output>`, `<Notice alert>`). `@osn/auth-ui`'s `LoadFailed` and `SignIn`, Musubi's failed-load lines, its page error, its deletion screens and its signed-out line, cire/host's save errors, guest-data notice and people limit, and cire/vendor's billing error move their controls out of the region; the toaster and cire/vendor's other billing and claim lines keep theirs, with the reason on the line. The lab's `NoticeActions` story passes its actions the same way, and the `musubi-passkey` end-to-end flow reads each line and its control from the notice box, with the control outside the alert. Nothing changes on screen.
