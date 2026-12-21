---
"@cire/ui": minor
"@cire/host": patch
"@shared/ui": patch
---

`@cire/ui` drops its `UsernameInput` and the `./username-input` export; use `ProfileHandleInput` from `@shared/ui/ui/profile-handle-input`. `@cire/host`'s add-host field renders `ProfileHandleInput`, which looks as before; its suggestion list now draws the portal menu's panel and eyebrow label, and the active suggestion takes the command palette's gold wash at the 6px corner, fading only under the pointer, with a 2px inset focus ring while the arrow keys move it or once the pointer leaves the list. The arrow keys scroll the active suggestion into view. `@shared/ui`'s `ProfileHandleInput` browser tests also check the ink fill's type floor, the claim face's type size and a press on either side of the box firing `onFocus` once each.
