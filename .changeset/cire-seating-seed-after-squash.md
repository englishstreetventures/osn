---
"@shared/infra": patch
---

The cire D1 squash test applies the dev seed to databases that hold every migration after the baseline, since the seed fills the columns those migrations add.
