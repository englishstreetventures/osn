---
type: regex
weight: 0.3
pattern: '^(?=.*\bartifacts?\b)(?=.*\b(?:e2e-results|measurements|screens)\b).*$|Artifacts tab'
flags: m
match: not_contains
target: { source: file, path: PR-BODY.md }
---
