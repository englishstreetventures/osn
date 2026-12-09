import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

describe("pages/[slug]/registry.astro (the gift list's route)", () => {
  const source = readFileSync(
    join(import.meta.dirname, "../../../src/pages/[slug]/registry.astro"),
    "utf8",
  );
  const code = source.replaceAll(/^\s*\/\/.*$/gm, "");

  it("reads the invite server-side", () => {
    expect(code).toContain("await fetchInvite(slug)");
  });

  it("never reads the list server-side — that read needs a household", () => {
    expect(code).not.toContain("fetchGiftRegistry");
  });

  it("404s an unknown wedding, and nothing else", () => {
    expect(code).toContain("result.kind === 'not-found'");
    expect(code).toContain("Astro.response.status = 404");
    expect(code).not.toContain("registry_not_found");
  });

  it("renders the gift shell for a real wedding, and the not-found one otherwise", () => {
    expect(code).toContain(
      "<GiftRegistryDocument apiUrl={API_URL} slug={slug!} invite={invite} />",
    );
    expect(code).toContain("<NotFoundDocument");
  });

  it("still renders the page when only the invite read failed", () => {
    expect(code).toContain("result.kind === 'ok' ? result.invite : null");
    expect(code).toContain("{result.kind === 'not-found' ? (");
  });
});
