---
"@cire/host": patch
"@shared/temporal": minor
"@tools/e2e": patch
"@tools/oxlint-house": patch
---

The host portal reads time through `@shared/temporal/now` and `@shared/temporal/iso` instead of `Date`, counts calendar days in one place (`src/lib/days.ts`), and ships no Temporal polyfill. An enquiry whose last message has no time and a past change with no upload time show no date, and an invite whose opened time is missing is not called opened. `@shared/temporal/iso` gains `epochMillisecondsToLocalIso`, the reader's own clock as ISO text with no offset. In the date picker, the days of the months beside the one shown and the prompt of an empty field are drawn in the full muted ink, which reads at 4.5:1 or more.
