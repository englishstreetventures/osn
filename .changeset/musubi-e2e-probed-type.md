---
"@tools/e2e": patch
---

The Musubi flows read an element's size, weight and colours again when the page replaced that element during the read, so a search result redrawn by a newer answer no longer fails the check of its size and weight.
