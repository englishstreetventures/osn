# Skills to invoke while implementing

Invoke these rather than reinventing what a skill already encodes. If none applies, follow the repo's own conventions (`AGENTS.md` and the `wiki/<product>/<product>-development.md` page for the product). When unsure whether a skill fits, invoke it — a wrong fit costs little.

| Part of the task | Skill |
|---|---|
| Any new UI — components, pages, layouts, visual or UX work | `design-system` first: it maps each surface to its `DESIGN.md`, says that document ships until the owner chooses another value, and names which design skill fits — `frontend-design:frontend-design` for a new screen, `stageshow` for a faux product UI or animated demo, `apple-design` in the plan; the motion pipeline (`find-animation-opportunities`, `animation-vocabulary`, `transitions-dev` for a named effect it lists, `animate`) at the end of the frontend part, as `design-system` orders it, `web-design-guidelines` to review the result. `prep-pr` then runs `review-design` on the branch, against the same documents and the shared component packages |
| HTML, CSS or client-side JS where a newer platform feature may replace a hand-built pattern | `modern-web-guidance`, per the `design-system` row that names its pinned `npx` command. Not for backend, scripts, tests or tooling |
| Page-load / Core Web Vitals profiling | `web-perf` |
| Anything Cloudflare — Workers, Pages, KV, D1, R2, Images, AI, Agents SDK, sandboxes, caching, bindings, config | `cloudflare`; writing or reviewing Worker code → `workers-best-practices`; running `wrangler` → `wrangler` |
| A deployed Worker misbehaving, a failed first deploy, setting or rotating a Worker secret | `debug-workers` |
| Durable Objects — stateful coordination, RPC, alarms, WebSockets | `durable-objects` |
| Sending or routing transactional email | `cloudflare-email-service`; the Resend transport → `resend:resend` |
| Turnstile / CAPTCHA / bot protection on a form | `turnstile-spin` |
| Building an AI agent — tools, structured output, streaming | `claude-api` for the Anthropic SDK and model or pricing questions |
| Implementing any feature or bugfix logic | No skill: write the failing test first, see it fail for the right reason, then the least code that passes it. The tests are the ones the plan lists (`wiki/conventions/testing-patterns.md` §What to test, and when) |
| Finishing the tests for changed cire source | `bun run --cwd cire/<pkg> test:mutation --changed` — kill or explain every survivor (`wiki/conventions/testing-patterns.md` §Mutation testing) |
| A bug, a test failure, unexpected behaviour | No skill: find the cause before changing anything. Reproduce it, read the whole error, check what changed, and follow the bad value back to where it starts. Test one guess at a time, and undo a change that did not help. Fix the cause, with a test that fails without the fix. After three failed fixes, question the design instead of trying a fourth |
| The feature is ambiguous or needs product direction | Stop building. In a session the owner is in, settle it with them as `.claude/skills/orchestrate/references/design-phase.md` §The spec says, keeping the worktree you have. A dispatched agent returns `NEEDS INPUT`. Work that needs phases goes to `orchestrate` Step 00 |
| Importing from or pushing to Figma designs | the `figma-*` skills |
| Opening a GitHub issue — a follow-up, a deferral, a bug found on the way | `write-issue` — repository, title, type, labels, a body that stands on its own, and the command that files it |
| Writing or editing a pull-request title and body | `write-pr` — the six sections, impact first, the `Closes` lines and what a public body may say about a tracker issue, the test plan, and the command that opens it |
| Writing or restructuring any page under `wiki/` (also `AGENTS.md`, `README.md`) | `write-wiki` — where to edit, frontmatter, core Obsidian/GitHub syntax, measured numbers; loads `obsidian:obsidian-markdown` only for embeds, block IDs, `.base`, `.canvas` or mermaid note links |
| Searching the wiki from the `obsidian` CLI | `obsidian:obsidian-cli` — local machine, Obsidian running. **Read only**: its write commands hit `main`'s worktree, not the branch |
| Reading a vendor doc, RFC or advisory from a URL | `obsidian:defuddle` when `defuddle` is installed — `defuddle parse <url> --md` strips the page chrome. Not for `.md` or raw URLs, which are already clean |
| A page-shaped set of records in the wiki that a table can no longer hold | `obsidian:obsidian-bases` for a `.base` view — **beside the prose, never instead of it**; it renders in Obsidian only |
| A phase, dependency or task graph worth seeing spatially | `obsidian:json-canvas` for a `.canvas` — same Obsidian-only caveat; keep the mermaid in the page for everyone else |

`write-wiki`, `write-issue`, `write-pr`, `design-system`, `review-design` and `debug-workers` are this repository's own, in `.claude/skills/`, and the skills `skills-lock.json` lists are pinned in `.agents/skills/`. Other skill names outside the `obsidian:`, `resend:` and `frontend-design:` prefixes are the user-level skills on the maintainer's machine; a remote session may not have them, in which case the repo conventions apply.
