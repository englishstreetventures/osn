---
"@cire/invites": patch
"@cire/theme": patch
"@tools/e2e": patch
---

A wedding invite's hero photo fades in as soon as it has downloaded, whether or not the page's scripts are running yet. The invite fetches its later parts only once the page has loaded, in every browser. The couple's colours are worked out once per scheme in the browser, and a cache may keep the redirect from the guest site's bare address for five minutes. The panel behind the couple's title follows one shared set of limits in every frame. `toneScheme` in `@cire/theme` takes the derived tokens instead of the seeds and preset.
