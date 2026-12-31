# Customer support, phase 2: plan review

`stress-plan`, 2026-12-31, against `origin/main` ff5fe7545c: 4 high, 8 medium, 9 low, none critical. Every finding is fixed in the plan; none was rejected.

| # | Finding | What the plan now does |
|---|---|---|
| H1 | Removing Cire data already sends 50 statements | One owner seat fewer a call; the ask at once touches no database |
| H2 | Three checks skip the tests they name | `test:d1` for the workerd tiers; `test` for cire-api |
| H3 | A new D1 test file is not run by `test:d1` | Named in both of cire-api's scripts |
| H4 | The hand-back run could start 34 Workers | Two passes: 28 of 32, held by a test |
| M1 | The routes alone would let someone on dev write a ticket | `SUPPORT_OPEN` keeps them shut until the pages merge |
| M2 | "The record's own time" was not defined | `doneAt`, else `at`, for each record, only for a finished removal |
| M3 | `shared/ui` is the wrong home | `cire/ui`, as the outline says |
| M4 | Two scopes end sessions in an earlier statement | Said, and the row waits for `nothingLeftToTake` |
| M5 | The sign-out at an account's deletion request is best effort | The plan rests on `allAppsDone()`; listed as a departure |
| M6 | "At once" was dropped for most deletions | Every deletion in cire-api asks at once |
| M7 | One drain for both of osn-api's queues ties two products' deletions together | Two drains; the rotated-session sweep gives up two chunks on dev |
| M8 | The rename blunts the inbox's foreign-origin test | It keeps a bare origin |

Low: the clock is stated as an assumption; the backup page, the replay's pinned counts, musubi's parity list, a local binding for osn-api, the answer when nothing is bound, the limiter on production, the flows' clean-up and timing, and every caller of `open` are in the plan.

## Second pass, on what the first pass changed

One medium and six low, all fixed: the replay takes finished records alone; one answer for `GET /api/support` while shut; the infra tests that list every name read; the numbers pinned at 8 chunks; `dev:osn` starts the support Worker; where the queue's statement goes in the erasure's batch; and the replay's cost grows only where support is expected.
