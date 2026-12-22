import { cleanup, render, screen } from "@tools/solid-testing";
import { afterEach, describe, expect, it, vi } from "vitest";

import "../../src/styles/global.css";

vi.mock("@shared/rp-auth/solid", async () => {
  const { SESSION, surfacesFetch } = await import("../test-support/dashboard");
  return {
    AuthProvider: (props: { children: unknown }) => props.children,
    useAuth: () => ({
      session: () => SESSION,
      activeProfileId: () => SESSION.osnProfileId,
      authFetch: surfacesFetch,
      logout: async () => {},
      sessionError: () => null,
      refresh: async () => SESSION,
    }),
  };
});
vi.mock("../../src/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../src/lib/api")>()),
  redirectToLogin: () => {},
  signOutToLogin: async () => {},
}));

import Eyebrow from "@cire/ui/eyebrow";

import { eyebrowOver } from "../../../host/tests/test-support/eyebrow-over";
import * as pictures from "../../../host/tests/test-support/picture-each";
import VendorApp from "../../src/components/VendorApp";
import { setThemePreference } from "../../src/lib/preferences";
import { ENQUIRY, ORGS } from "../test-support/dashboard";
import { useFallbackFonts } from "../test-support/fonts";

const pictureEach = (name: string) =>
  pictures.pictureEach(name, {
    dir: "../../../../e2e-artifacts/cire-eyebrows/vendor",
    setTheme: setThemePreference,
  });

function renderPortal(hash: string) {
  useFallbackFonts();
  history.replaceState(null, "", `/${hash}`);
  render(() => (
    <div class="@container/frame">
      <VendorApp />
    </div>
  ));
}

afterEach(() => {
  cleanup();
  setThemePreference("system");
  localStorage.clear();
  document.documentElement.removeAttribute("style");
  history.replaceState(null, "", "/");
});

describe("a vendor view's heading stands without an eyebrow", () => {
  it("is read by a reader that sees a kept one", () => {
    render(() => (
      <div>
        <Eyebrow>Kept</Eyebrow>
        <h2>Heading</h2>
      </div>
    ));
    expect(eyebrowOver(screen.getByRole("heading", { name: "Heading" }))).toBe("Kept");
  });

  it("in the enquiries inbox", async () => {
    renderPortal("#/enquiries");
    await screen.findByRole(
      "button",
      { name: new RegExp(ENQUIRY.weddingName) },
      { timeout: 5_000 },
    );
    expect(eyebrowOver(screen.getByRole("heading", { name: "Your inbox" }))).toBe("");
    await pictureEach("inbox");
  });

  it("in the listing editor", async () => {
    renderPortal("");
    (await screen.findByRole("button", { name: new RegExp(ORGS[0]!.name) })).click();
    await screen.findByRole("button", { name: "Save listing" }, { timeout: 5_000 });
    expect(eyebrowOver(screen.getByRole("heading", { name: ORGS[0]!.name }))).toBe("");
    await pictureEach("listing");
  });
});
