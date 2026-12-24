import { cleanup, render, screen } from "@tools/solid-testing";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cdp, page } from "vitest/browser";

import "../../src/styles/global.css";

const { authFetch } = vi.hoisted(() => ({ authFetch: vi.fn() }));
vi.mock("@shared/rp-auth/solid", () => ({ useAuth: () => ({ authFetch }) }));
vi.mock("../../src/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../src/lib/api")>()),
  apiUrl: (path: string) => `https://api.test${path}`,
  isAuthExpired: () => false,
  redirectToLogin: () => {},
}));

import { createCompact, ViewBarContext } from "../../src/components/ViewBar";
import { renderOrganiserPage } from "../test-support/organiser-page";
import { resetViewCaches } from "../test-support/view-caches";

const setBrowserText = async (px: number) => {
  await cdp().send("Page.setFontSizes", { fontSizes: { standard: px } });
  await expect.poll(() => getComputedStyle(document.documentElement).fontSize).toBe(`${px}px`);
};

const json = (body: unknown) =>
  new Response(JSON.stringify(body), { headers: { "Content-Type": "application/json" } });

afterEach(async () => {
  cleanup();
  resetViewCaches();
  await setBrowserText(16);
});

function Layout() {
  const { compact } = createCompact(
    () => 40,
    () => false,
  );
  return <p>{compact() ? "narrow" : "wide"}</p>;
}

describe("the module panel's layouts, measured in the reader's text size", () => {
  it.each([
    { text: 16, layout: "wide" },
    { text: 20, layout: "narrow" },
  ])("a 40rem layout in a 700 px panel is $layout at $text px", async ({ text, layout }) => {
    await setBrowserText(text);
    render(() => (
      <ViewBarContext
        value={{
          mount: () => undefined,
          panelWidth: () => 700,
          hold: () => () => {},
          replaceTabs: () => () => {},
        }}
      >
        <Layout />
      </ViewBarContext>
    ));
    expect(screen.getByText(layout)).toBeTruthy();
  });

  it.each([
    { text: 16, icons: false },
    { text: 20, icons: true },
  ])("a 700 px page's sub-tabs are icons alone: $icons, at $text px", async ({ text, icons }) => {
    authFetch.mockImplementation(async () => json({}));
    await page.viewport(700, 800);
    await setBrowserText(text);
    renderOrganiserPage({ module: "settings", sub: "wedding" });
    const tab = await screen.findByRole("tab", { name: "Co-hosts" });
    await expect.poll(() => tab.hasAttribute("data-tip")).toBe(icons);
  });
});
