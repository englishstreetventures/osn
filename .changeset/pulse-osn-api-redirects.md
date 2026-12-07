---
"@pulse/api": patch
---

pulse-api calls osn-api through one function, `osnFetch()` (`lib/osn-api-url.ts`), from the graph bridge, the leave-Pulse bridge and both key registrations, the rotation included. It sets `redirect: "manual"` over whatever its caller passes: each request goes to `OSN_API_URL` alone, and a 3xx answer fails the call. Its comment and `wiki/pulse/pulse.md` state how a Worker bundle and the Bun host each meet the deployed-tier test.
