import { resetToasts, Toaster } from "@shared/toast";
import { cleanup, render, screen, waitFor, within } from "@tools/solid-testing";
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { page, userEvent } from "vitest/browser";

import "../../src/styles/global.css";

import BudgetView from "../../src/components/BudgetView";
import { __resetBudgetCache } from "../../src/lib/budget-store";
import { __resetVendorsCache } from "../../src/lib/vendors-store";
import { PanelShell } from "../test-support/panel-shell";
import {
  createVendorBudgetServer,
  EXTRAS,
  lineRow,
  WEDDING,
} from "../test-support/vendor-budget-server";

let server: ReturnType<typeof createVendorBudgetServer>;
vi.mock("@shared/rp-auth/solid", () => ({
  useAuth: () => ({ authFetch: (url: string, init?: RequestInit) => server.authFetch(url, init) }),
}));

const SHOTS = "../../../../e2e-artifacts/cire-host/budget-extras";
const WAY_IN = "Costs couples often miss";
const PHONE = 390;
const DESK = 1280;

beforeEach(() => {
  __resetBudgetCache();
  __resetVendorsCache();
  server = createVendorBudgetServer();
  server.state.extras = EXTRAS;
  server.state.items = [
    lineRow({ id: "hall", name: "Hall hire", category: "venue", quotedMinor: 900_000 }),
  ];
});

afterEach(() => {
  resetToasts();
  cleanup();
  document.documentElement.removeAttribute("data-theme");
});

const settled = () =>
  Promise.all(document.getAnimations().map((animation) => animation.finished.catch(() => {})));

async function show(width: number) {
  await page.viewport(width, 900);
  render(() => (
    <>
      <main style={{ padding: "16px" }}>
        <PanelShell>
          <BudgetView weddingId={WEDDING} canEdit canManage vendorsOpen={false} />
        </PanelShell>
      </main>
      <Toaster position="bottom-right" topLayer />
    </>
  ));
  await screen.findByRole("button", { name: "Add item" });
}

const button = (name: string) => screen.getByRole("button", { name });
const focused = () => {
  const el = document.activeElement!;
  return el.getAttribute("aria-label") ?? el.textContent;
};
const pressKey = (name: string) => {
  button(name).focus();
  return userEvent.keyboard("{Enter}");
};
const openList = async () => {
  await userEvent.click(button("Add item"));
  await userEvent.click(button(WAY_IN));
  await settled();
};

describe.each([
  ["beside the list", DESK],
  ["in the list, on a phone", PHONE],
])("focus, with the costs %s", (_where, width) => {
  it("goes to the list's heading, then from cost to cost, and back to Add item", async () => {
    await show(width);
    await userEvent.click(button("Add item"));
    await pressKey(WAY_IN);
    expect(document.activeElement!.tagName).toBe("H3");
    expect(focused()).toBe(WAY_IN);

    const gaps: string[] = [];
    const seen = (event: AnimationEvent) => {
      if (event.animationName === "row-open") gaps.push((event.target as Element).textContent);
    };
    document.addEventListener("animationstart", seen);
    onTestFinished(() => document.removeEventListener("animationstart", seen));
    const release = server.hold("POST /budget/extras");
    await pressKey("Add Corkage to your budget");
    expect(focused()).toBe("Add Corkage to your budget");
    release();
    await waitFor(() =>
      expect(focused()).toBe("Add Weekend or public holiday surcharge to your budget"),
    );
    await waitFor(() => expect(gaps).toEqual([expect.stringMatching(/^Corkage/)]));
    await pressKey("Add Insurance to your budget");
    await waitFor(() => expect(focused()).toBe("Add Postage to your budget"));

    await userEvent.click(button("Close"));
    expect(focused()).toBe("Add item");
  });

  it("stays on a cost that was refused", async () => {
    await show(width);
    await openList();
    server.refuse("POST /budget/extras", 500);
    await pressKey("Add Corkage to your budget");
    await screen.findByText("Couldn't add “Corkage”. Try again in a moment.");
    await waitFor(() => expect(server.reads("/budget")).toBe(2));
    expect(focused()).toBe("Add Corkage to your budget");
  });

  it("goes to Undo from a key press on Dismiss, and to the next cost from a pointer's", async () => {
    await show(width);
    await openList();
    await pressKey("Dismiss Corkage");
    await waitFor(() => expect(focused()).toBe("Undo dismissing “Corkage”"));
    await userEvent.keyboard("{Enter}");
    await waitFor(() => expect(focused()).toBe("Dismiss Corkage"));
    await userEvent.click(button("Dismiss Corkage"));
    expect(focused()).toBe("Add Weekend or public holiday surcharge to your budget");
  });
});

const LONG = "Weekendorpublicholidaysurchargeforthehallthekitchenandeverychairinthewholeglasshouse";

describe.each(["light", "dark"] as const)("how the costs look, in %s", (theme) => {
  const shoot = async (name: string, width: number) => {
    await document.fonts.ready;
    await settled();
    expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(width);
    for (const row of document.querySelectorAll("main li"))
      expect(row.scrollWidth).toBeLessThanOrEqual(row.clientWidth);
    await page.viewport(width, Math.max(500, Math.ceil(document.body.scrollHeight)));
    await page.screenshot({ path: `${SHOTS}/${name}-${width}-${theme}.png` });
    await page.viewport(width, 900);
  };

  it.each([320, PHONE, 768, DESK, 1920])("keeps inside the page at %dpx", async (width) => {
    document.documentElement.dataset["theme"] = theme;
    server.state.extras = EXTRAS.map((extra) =>
      extra.key === "postage" ? { ...extra, name: LONG, ask: `${extra.ask} ${LONG}` } : extra,
    );
    server.state.dismissed.add("insurance");
    await show(width);
    await userEvent.click(button("Add item"));
    await shoot("way-in", width);
    await userEvent.click(button(WAY_IN));
    await userEvent.click(button("Add Corkage to your budget"));
    await screen.findByText("Added");
    await shoot("one-added", width);
    await userEvent.click(button("Show 1 dismissed"));
    for (const add of screen.getAllByRole("button", { name: /^Add .+ to your budget$/ }))
      await userEvent.click(add);
    await waitFor(() => expect(screen.getAllByText("Added")).toHaveLength(EXTRAS.length));
    await shoot("all-added", width);

    await userEvent.click(button("Hall hire"));
    expect(
      within(screen.getByRole("list", { name: "Ask about extras" })).getAllByRole("listitem"),
    ).toHaveLength(3);
    await shoot("questions", width);
    cleanup();

    __resetBudgetCache();
    server.state.items = [];
    await show(width);
    await shoot("empty", width);
  });
});
