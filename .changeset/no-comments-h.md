---
"@tools/e2e": patch
"@tools/lab": patch
"@tools/metrics": patch
"@tools/oxlint-house": patch
"@tools/pr-metrics": patch
"@tools/stryker": patch
---

Delete prose comments. What stays: directives, one-line `// WARNING:` and `// DEFER:` comments, TSDoc on exports and licence headers. The lab story test is now `tests/stories.dom.test.tsx` in the `unit-dom` project. No behaviour change.
