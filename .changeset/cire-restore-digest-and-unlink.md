---
"@cire/api": patch
---

A host's stopped RSVP digest and a guest's unlink of their Musubi account outlive a restore of the database. Each one that changed something writes a record outside it, after the answer where the Worker can wait for it, and the replay after a restore applies it again. A record that cannot be written is logged and the change stands. The replay of an account's erasure, or of its removed guest links, now leaves a row made once that request had finished, a new link, seat or session mark among them. While the restore's stop stands, the daily RSVP digest sends nothing, and the next run covers the days between, up to seven. A person can change their digest switch 10 times a minute.
