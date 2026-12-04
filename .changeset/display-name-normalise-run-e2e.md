---
"@tools/e2e": patch
---

`musubi-display-name-sweep` plants profiles with names stored before the display-name rule and drives osn-api's display-name run over them: a dry run counts each under its reason and changes nothing, an applied run trims or stores none as the rule says and leaves a conforming name alone, and a second run writes nothing. The suite's seed passes every display name through `seedDisplayName`.
