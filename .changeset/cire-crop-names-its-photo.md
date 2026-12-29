---
"@cire/api": patch
"@cire/host": patch
"@tools/e2e": patch
---

A crop is stored only for the photo it was drawn on. A crop save names that photo by the `v` of its URL, and the API refuses it with 409 `image_changed` when a co-host has replaced or removed the photo meanwhile. The host portal then says so and shows the photo there now. This covers event photos and the invite's hero, story and closing images.
