---
"@cire/invites": patch
---

Add the `unit-hydrate` test project: it renders an island with the server
compile, starts it on that HTML with the client compile and Astro's own Solid
client, and checks that a returning household's title turns to the welcome in
every frame. It runs in the package's `test` script.
