---
"@cire/ui": minor
"@cire/host": patch
"@shared/ui": patch
---

`@cire/ui` drops its `UsernameInput` and the `./username-input` export; use `ProfileHandleInput` from `@shared/ui/ui/profile-handle-input`. `@cire/host`'s add-host field renders `ProfileHandleInput`, with no visible change. `@shared/ui`'s `ProfileHandleInput` browser tests also check the ink fill's type floor, the claim face's type size and a press on either side of the box firing `onFocus` once each.
