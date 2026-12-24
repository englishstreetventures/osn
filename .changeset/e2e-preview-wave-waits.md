---
"@tools/e2e": patch
---

The invite builder's preview steps wait for the section menu to leave before the page clock is paused, and poll the preview's focus ring until it is drawn. The email-change flow records whether the reloaded wait shows the request's number, not the random number itself, so two runs write the same `results.json`.
