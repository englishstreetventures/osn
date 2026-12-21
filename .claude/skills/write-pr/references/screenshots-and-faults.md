# Screenshots table recipe and common PR-body faults

## Screenshots HTML table

Host screenshots on an orphan `assets/<branch slug>` branch (never on the feature branch) and link by raw URL (`https://raw.githubusercontent.com/englishstreetventures/osn/assets/<slug>/<file>.png`).

- Side by side in one HTML `<table>` per comparison, caption over each image, 2–3 images per row, row width at most `1000px`.
- Always set `width` so nothing renders taller than `800px`: phone (390px @ 2×) → `width="360"`; desktop (1280–1440px) → `width="480"` (two per row). Never bare `<img>` or `![](https://raw.githubusercontent...)`.
- Pair what the reviewer compares: light beside dark, before beside after, narrow beside wide.
- A tracker fix shows only what the screen now does (no before shot).

```html
<table><tr><th>Musubi dark, device light</th><th>Musubi light, device dark</th></tr>
<tr><td><img src="https://raw.githubusercontent.com/englishstreetventures/osn/assets/osn-2058-challenge-shots/musubi-dark-device-light.png" alt="Musubi dark, device light" width="360"></td>
<td><img src="https://raw.githubusercontent.com/englishstreetventures/osn/assets/osn-2058-challenge-shots/musubi-light-device-dark.png" alt="Musubi light, device dark" width="360"></td></tr></table>
```

## The faults, by name

Each of these has shipped in this repository's pull requests:

| Fault | Looks like | Instead |
|---|---|---|
| Says it closes nothing | `This branch closes no issue.` above closing lines appended later | Every closing line in `## Issues`, prose agreeing with them |
| No issue at all | No `Closes` and no `Part of` on a branch started from an issue | Step 4, Issues rule 1 |
| Last part left as `Part of` | Final PR still writes `Part of #N`, leaving the issue open | Check Done when + timeline; finishing PR writes `Closes` |
| Said three times | Table + comma-joined `Closes` + single lines for the same issues | One `Closes` line per issue |
| Closed and raised | Same tracker issue in `Closes` and **Raised against this branch** | Fixed issue goes in `Closes` only (Issues rule 6) |
| Tracker finding in public | Finding ID, title, or defect mechanics in public prose/title/commits | Bare `englishstreetventures/osn-tracker#N` only |
| Gate with no commit | Test plan omitting the commit SHA | `Commit` column on every row |
| Gate left to CI | "`ci.yml` runs it on this PR" as Result | `NOT RUN — left to CI` |
| No test plan | Missing `## Test plan` | Keep the six-heading skeleton from Step 1 |
| Buried owner action | Production migration in `## Follow-ups` or middle of Summary | Bold lead-in at the end of `## Impact` |
| Change without why | "Adds a `resend` route" with no user outcome | `## Impact`: who is better off and by how much |
| Next steps with no issue | "Note for whoever lands second…" or `## Follow-ups` | Issue number, or unverified line under `## Test plan` |
| File-list summary | Summary built from function/file names | What changes, for whom, and why |
| Personal detail | Owner email address in public body | Leave it out |
| Evidence only in an artifact | Impact number or required screenshot shown only in Artifacts tab | Put it in the body; artifact holds full output |
| Stale artifact | Artifact tied to an older commit after a fix push | Rebuild and re-publish on the new head |
| Component with no lab story | `@shared/ui` / `@cire/ui` / `@osn/auth-ui` change with no `### Lab stories` | Add `### Lab stories` at the end of `## Summary` |
