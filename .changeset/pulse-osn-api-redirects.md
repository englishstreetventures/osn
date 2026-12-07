---
"@pulse/api": patch
---

pulse-api's calls to osn-api (the graph bridge, the leave-Pulse bridge and both key registrations, the rotation included) pass `redirect: "manual"`: each request goes to `OSN_API_URL` alone, and a 3xx answer fails the call. The comment on `osnApiUrl()` and `wiki/pulse/pulse.md` state how a Worker bundle and the Bun host each meet the deployed-tier test.
