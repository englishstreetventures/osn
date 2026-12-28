---
"@tools/stryker": patch
---

`test:mutation --changed` no longer fails on a changed file whose name holds glob characters, as an Astro dynamic route does (`[key].json.ts`): the entry escapes them, so Stryker reads it as that one file and keeps the line range.
