---
"@tools/local-ai": minor
"@shared/dev-urls": minor
---

`bun run dev:osn` and `bun run dev:cire` start a local Musubi AI Worker on `https://ai.musubi.localhost`, with a stand-in for the model, and `dev-env` names it to osn-api and cire-api in `AI_HTTP_URL`. `bun run --cwd tools/local-ai start` runs it alone, on port 8791.
