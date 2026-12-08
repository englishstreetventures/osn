---
"@cire/host": patch
---

Tests only: the tests that open the phone menu sheet or the narrow invite preview load the sheet's `MenuSheet` chunk or the Gilded wave module in a `beforeAll` first. A cold load of either, on a loaded CI runner, could outlast the one-second wait for the sheet or the preview, and failed `ModuleSidebar.test.tsx` and `InviteBuilder.test.tsx` now and then.
