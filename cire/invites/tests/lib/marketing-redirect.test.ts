import { expect, it } from "vitest";

import { MARKETING_URL, marketingRedirect } from "../../src/lib/invite";

it("sends the bare domain to the marketing site, temporarily, cached for five minutes", () => {
  const response = marketingRedirect();

  expect(response.status).toBe(302);
  expect(response.headers.get("Location")).toBe(MARKETING_URL);
  expect(response.headers.get("Cache-Control")).toBe("public, max-age=300");
  expect(response.body).toBeNull();
});

it("leaves its headers open, for the middleware to add the security ones", () => {
  const { headers } = marketingRedirect();
  headers.set("X-Frame-Options", "DENY");
  expect(headers.get("X-Frame-Options")).toBe("DENY");
});
