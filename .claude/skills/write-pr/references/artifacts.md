# PR Artifacts tab — upload and deletion protocol

Open this file only when publishing, updating, or deleting evidence on a pull request's **Artifacts** tab (not on a branch that fixes or leaves open a tracker finding, or stacks on/under one).

## Allowed artifacts

| Artifact name | Holds | Type |
|---|---|---|
| `e2e-results` | Each flow the run went through: name, status, step names, assertions (built by the `jq` command below and nothing else) | `generic` |
| `measurements` | Raw output of each command this run ran for a number in `## Impact` or a `###` decision: bundle sizes, query counts, timings | `generic` |
| `screens` | Every screenshot the run took of the dev stack when the body's table holds only comparison pairs; one HTML page with images inlined as `data:` URLs | `embedded_html` |

Never publish: anything from a branch touching a tracker finding; any review report or number from one; failure output, logs, or request lines (tokens, seeded addresses, local paths); anything from production or personal data.

## Build, scrub, and publish

Write files under `/tmp/artifacts-<branch slug>/`, never inside the checkout.

Build `e2e-results`:

```bash
jq -r '.flows[] | "## \(.flow): \(.status)\n\n" + (.steps | map("- " + .) | join("\n")) + "\n\n" + (.assertions | map("- \(if .pass then "pass" else "FAIL" end): \(.name)") | join("\n")) + "\n"' e2e-artifacts/results.json
```

Scrub every Markdown artifact before publishing — this must return no matches:

```bash
grep -niE '(^|[^a-z0-9])[spc][-‐‑–][a-z][0-9]+|tracker|[a-z0-9._%+-]+(@|%40|&#64;)[a-z0-9.-]+\.[a-z]{2,}|bearer |eyJ[A-Za-z0-9_-]{10,}|/Users/|/home/' <artifact file>
```

For `screens`, visually inspect every image: seeded dev data only, no local address bar, profile, or notification.

Publish once the PR is open and pushed, tied to GitHub's head commit:

```bash
HEAD_SHA=$(gh api "repos/englishstreetventures/osn/pulls/<n>" --jq .head.sha)
[ "$HEAD_SHA" = "$(git rev-parse HEAD)" ] || echo "head moved: rebuild the evidence first"
gh api -X PUT "repos/englishstreetventures/osn/pulls/<n>/artifacts/<name>" \
  -f type=<generic|embedded_html> -f commit_oid="$HEAD_SHA" -F body=@<artifact file> \
  --jq '"\(.number) \(.name) \(.commit_oid)"'
```

List existing artifacts on the PR:

```bash
gh api "repos/englishstreetventures/osn/pulls/<n>/artifacts" --jq '.[] | "\(.number) \(.name) \(.commit_oid)"'
```

## Rules

- Pass `type` (`generic` or `embedded_html`) on every publish; content is UTF-8 text (`screens` inlines images as `data:` URLs).
- Publishing again preserves earlier versions; **to retract a leak, delete the artifact at once** and tell the owner what it held:
  ```bash
  gh api -X DELETE "repos/englishstreetventures/osn/pulls/<n>/artifacts/<name>"
  ```
- After any push, re-run the command behind each artifact and re-publish tied to the new `HEAD_SHA` (check `{state, merged}` first; never modify a merged/closed PR's artifacts).
- Cite the artifact in the `## Test plan` **Result** cell only after the publish succeeds (e.g., `7 flows pass, 0 fail — every flow in artifact e2e-results`).
