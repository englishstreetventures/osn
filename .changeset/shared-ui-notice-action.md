---
"@shared/ui": minor
"@osn/auth-ui": minor
"@musubi/social": patch
"@tools/lab": patch
---

- `@shared/ui`: `NoticeAction`, from `@shared/ui/ui/notice`, is the underlined button that ends a notice's line ("Try again", "Lost your passkey?"). It keeps the line's ink, is underlined at rest and set at 500, draws `Button`'s focus ring, and is `type="button"`.
- `@osn/auth-ui`: `InlineAction` and its `./InlineAction` export are gone; `SignIn` and `LoadFailed` draw `NoticeAction`. `LoadFailed` is exported as `./LoadFailed` and takes `retrying`, which takes Try again away while a retry is out; a Try again pressed with focus on it leaves focus on the line meanwhile, and gets it back if the retry fails.
- `@musubi/social`: the profile list's failed-load line is `@osn/auth-ui`'s `LoadFailed`, the Security views' line; what it says does not change. `PageErrorBoundary`, the account-deletion screens and `/confirm/:requestId` draw `NoticeAction`; nothing changes on screen.
- `@tools/lab`: the `NoticeActions` story in `shared/ui/feedback`, and `NoticeAction` on the overview.
