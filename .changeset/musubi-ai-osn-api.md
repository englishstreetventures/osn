---
"@osn/api": minor
"@osn/db": minor
"@musubi/ai": minor
"@musubi/infra": minor
"@shared/infra": patch
---

osn-api uses the Musubi AI Worker on dev, where its flag is now on. osn-api keeps a random wallet id for each account that opens one, adds the person's Musubi AI data to their export (2,000 calls a page, at most 40,000), and tells the Worker to forget every deleted wallet and profile, from a queue it sends until the Worker answers. An operator's route, on dev and local alone, opens a wallet and approves Cire to spend from it, and `musubi/ai/scripts/dev-ledger.ts` adds credits to it and reads what a call cost. The sweep of rotated sessions deletes at most 8 chunks a run where no limit is set, as on dev.
