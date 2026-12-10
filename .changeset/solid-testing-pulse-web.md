---
"@pulse/web": minor
---

Tests import `render` and the testing-library queries from `@tools/solid-testing` in place of `@solidjs/testing-library`. Routed tests mount their pages with `renderAt` from `@tools/solid-testing/router` in place of a hand-built `MemoryRouter`. The `/welcome` page's comment now says what the page does for a visitor who is not signed in: it asks them to sign in.
