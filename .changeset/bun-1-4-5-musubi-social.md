---
"@musubi/social": patch
---

The account-menu browser test waits for its trigger to become accessible
before clicking it. Kobalte clears the `aria-hidden` the previous test's menu
left on `<body>` a frame later, and under Bun 1.4.5 the test read the trigger
inside that window.
