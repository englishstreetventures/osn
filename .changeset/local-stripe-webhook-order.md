---
"@tools/local-stripe": patch
---

Deliver the events an API request or the clock sets off one at a time, in the order they were made: each waits until the one before has had its first attempts, so a trial that turns active sends `customer.subscription.updated` before its `invoice.paid` on every run. A refused event still holds the next back only for its first attempts; its background retries run on their own. An event that cannot be sent at all, as when the store fails to save, is given up with one stderr line, and the events after it still go out. An admin call still sends its own events as it goes.
