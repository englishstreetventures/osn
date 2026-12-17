---
"@shared/ui": minor
"@pulse/web": patch
"@tools/lab": patch
"@musubi/social": patch
"@cire/host": patch
"@cire/ui": patch
"@cire/vendor": patch
"@osn/auth-ui": patch
"@tools/oxlint-house": patch
---

`@shared/ui`'s `Tabs` runs on UI SDK's tabs instead of Kobalte's, and `@shared/ui` no longer depends on `@kobalte/core`, so no package in the monorepo does. `Tabs` takes `value`, `defaultValue` and `onValueChange`, in place of `onChange`, and `TabsList` takes `aria-label` or `aria-labelledby`; the parts keep their names and looks. The arrow keys, Home and End move and choose, wrapping at the ends, and a disabled tab takes the focus but is never chosen. A tab points `aria-controls` at its panel only while that panel is on the page. In a forced-colours theme the chosen tab is underlined. A disabled tab is dimmed to half and takes no hover fill, and a tab fades only its colour and background, on the fast motion step. A panel that takes focus from the keyboard shows the browser's focus ring, as a tab does. pulse's guest list names its tab row with the modal's title, and the lab's tab stories name theirs. `cire/host` drops the `global.css` rule that cancelled a padding scroll lock, which only Kobalte's lock needed, and it and `cire/vendor` stop scanning `@shared/ui`'s `tabs.tsx` for classes, since neither draws tabs. Every package's test config drops the `@solid-primitives` inline that Kobalte needed under happy-dom, and the tests and comments that named Kobalte name UI SDK.
