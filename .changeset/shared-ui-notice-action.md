---
"@shared/ui": minor
"@osn/auth-ui": minor
"@musubi/social": patch
"@tools/lab": patch
---

- `@shared/ui`: `NoticeAction`, from `@shared/ui/ui/notice`, is the underlined button that ends a notice's line ("Try again", "Lost your passkey?"). It keeps the line's ink, is underlined at rest and set at 500, draws `Button`'s focus ring, and is `type="button"`.
- `@osn/auth-ui`: `InlineAction` and its `./InlineAction` export are gone; `SignIn` and `LoadFailed` draw `NoticeAction`. `LoadFailed` is exported as `./LoadFailed` and takes `retrying`, which takes Try again away while a retry is out.
- `@musubi/social`: the profile list's failed-load line is `LoadFailed`, so an ended session there says to sign in and offers no Try again, as the Security views do. `PageErrorBoundary` and the account-deletion screens draw `NoticeAction`; nothing changes on screen.
- `@tools/lab`: `shared/ui/feedback` → `NoticeActions`, and `NoticeAction` on the overview.
