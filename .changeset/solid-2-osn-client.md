---
"@osn/client": minor
---

On Solid 2. `AuthProvider`'s `session` is an accessor, not a resource: `undefined` until the first load answers (it never suspends, so a page outside any `<Loading>` draws signed out meanwhile), `null` signed out, and a read after a failed load throws that failure. The new `sessionError` accessor says why the last load failed without throwing. `profiles` is an accessor too, and `isPending(profiles)` is true while `refetchProfiles` is out. `AuthContext` defaults to `null`.
