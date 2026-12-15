---
"@osn/api": patch
---

The four routes whose JSON body may be absent (`POST /totp/enroll/begin`, `DELETE /totp`, `DELETE /passkeys/:id`, account restore) take `parse: [parseOptionalJson, "application/json"]`, so an empty body still reaches the handler as `{}` and the OpenAPI document keeps their `application/json` request body. `GET /dev/login` refuses a `secret` query parameter itself. `GET /account/deletion-preview` and `DELETE /account`'s 409 send their large bodies without Elysia's response normalising, whose cost grows with the body.
