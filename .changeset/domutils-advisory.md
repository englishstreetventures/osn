---
"@cire/build-tools": patch
---

Install a patched `domutils`: a root override moves `css-select`, which `svgo` (installed through `astro`) uses, to 7.0.0. No build here loads `svgo`, so no build output changes.
