import { cleanup, render, screen } from "@tools/solid-testing";
import { createSignal, flush } from "solid-js";
import { afterEach, describe, expect, it, vi } from "vitest";
import { page } from "vitest/browser";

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
import { setBrowserText } from "../test-support/browser-text";
import { renderOrganiserPage } from "../test-support/organiser-page";
import { NO_BUDGET } from "../test-support/vendor-budget-server";
import { resetViewCaches } from "../test-support/view-caches";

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
    { text: 16, at700: "wide", at818: "wide" },
    { text: 20, at700: "narrow", at818: "narrow" },
  ])("a 40rem layout at $text px is $at700 at 700 px, and wide again from 41rem", async (row) => {
    await setBrowserText(row.text);
    const [width, setWidth] = createSignal(700);
    render(() => (
      <ViewBarContext
        value={{
          mount: () => undefined,
          panelWidth: width,
          hold: () => () => {},
          replaceTabs: () => () => {},
        }}
      >
        <Layout />
      </ViewBarContext>
    ));
    expect(screen.getByText(row.at700)).toBeTruthy();
    setWidth(818);
    flush();
    expect(screen.getByText(row.at818)).toBeTruthy();
    setWidth(820);
    flush();
    expect(screen.getByText("wide")).toBeTruthy();
  });

  it.each([
    { text: 16, icons: false },
    { text: 20, icons: true },
  ])("a 700 px page's sub-tabs are icons alone: $icons, at $text px", async ({ text, icons }) => {
    authFetch.mockImplementation(async (input: unknown) =>
      json(String(input).endsWith("/budget") ? NO_BUDGET : {}),
    );
    await page.viewport(700, 800);
    await setBrowserText(text);
    renderOrganiserPage({ module: "settings", sub: "wedding" });
    const tab = await screen.findByRole("tab", { name: "Co-hosts" });
    await expect.poll(() => tab.hasAttribute("data-tip")).toBe(icons);
  });
});
