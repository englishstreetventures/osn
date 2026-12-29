---
"@cire/api": patch
---

The local dev server adds two weddings, one per code style, with claim codes from the real generator when `CIRE_LOCAL_MINTED_CODES=1`, and logs each household's code and guest page as it starts. It also starts again on a `CIRE_LOCAL_DB_PATH` file it has already seeded.
