# Customer support, phase 1: plan review

`stress-plan`, 2026-12-30, against `origin/main` 28a27b8f8f. Every finding below is fixed in the plan unless its row says otherwise.

| # | Finding | What the plan now does |
|---|---|---|
| 1 | `Referrer-Policy: no-referrer` makes browsers send `Origin: null`, so every inbox form fails its own check | `same-origin`; `null` never accepted; the browser flow submits every form |
| 2 | Task 3's cases need routes that Task 4 built | The routes move to Task 3; Task 4 is design and the flow |
| 3 | A group answer compared times, so it could cover an unseen message | Ticket and message ids, 50 a page |
| 4 | `tidy` outlived its caller, passed dev's 50 statements and let a dead mail service hold up deletion | Retention first; rounds of 5; at most 30 statements for email; `waitUntil` over all of it; S20 |
| 5 | Dev email needs both sending domains set up | An owner action; a delivered answer is phase 2's proof |
| 6 | A second ticket in one hour could go unannounced | The next hour's row, with `send_after` |
| 7 | Six writes with a missing or wrong prior state | Each has a row in the invariant table |
| 8 | A caller's key was a global primary key | `send_key`, unique within the ticket |
| 9 | Owner emails with no address could block answers | Never claimed; answers first; deleted after 7 days |
| 10 | `subject_kind` had no source and could break `forgetSubjects` | Set from the sender; may outlive the id and name |
| 11 | A cited limit was not checked | The same day range as `raiseLimit` |
| 12 | Port 8791 is taken | 8792, registered in `shared/dev-urls` |
| 13 | The copied bridge refuses every inbox form | It passes `Origin` through on inbox paths alone |
| 14 | The browser flow named a fixed day | Today's, masked, off the suite clock |
| 15 | The searches missed files | Wider pattern; `expect` 14 in `ci.yml` |
| 16 | The reason given for `/health/support` was wrong | Corrected; phase 2 adds the Access check once Access is set up |
| 17 | The stack half of the bundle test stayed red until Task 5 | Moved to Task 5 |
| 18 | Nothing ran osn-api against the real Worker | `support-binding.ts`, run by `bindings.test.ts` |
| 19 | The contract lacked a limit read, a status, link origins and sender checks | Added |
| 20 | Search was case-sensitive | `lower(reply_to)`; S18 |

Low findings: all fixed but one. Which Access application the inbox joins stands as the owner approved it (§Decided).

The email stand-in was probed, not assumed: on Miniflare 4.20260730.0 a refusal's `code` is lost through a service binding at compatibility date 2025-03-01, and kept through `wrappedBindings`.

## Second pass, on what the first pass changed

| # | Finding | What the plan now does |
|---|---|---|
| 1 | A failed email was due again at once, so one run could fail it for good or never reach the next | Every failure moves `send_after` on; S7 case |
| 2 | "Newest message" by time still missed a late commit | `seq`, the commit order |
| 3 | Two lost claims allowed a third copy | `failed`, unsent |
| 4 | S20 could not count, and its order half could not fail | Two named in-process measurements; the send hangs |
| 5 | A backlog sent many "tickets waiting" emails | The newest goes, the rest are deleted |
| 6 | `signed_out_tickets` could not alert twice in a day | A cleared row is raised again |
| 7 | A later ticket in an hour may be announced up to six hours late | Stated, and put to the owner as an assumption |
| 8 | Low: double click shown as stale; `limit()` after a clear; the deployed senders unchecked; 50 sends against 50 external requests | All fixed; 40 a run |
