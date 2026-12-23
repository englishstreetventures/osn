import { cleanup, fireEvent, render, screen, waitFor, within } from "@tools/solid-testing";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";

import "../../src/styles/global.css";

const { authFetch } = vi.hoisted(() => ({ authFetch: vi.fn() }));
vi.mock("@shared/rp-auth/solid", () => ({
  useAuth: () => ({ authFetch, activeProfileId: () => "usr_amy" }),
}));
vi.mock("../../src/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../src/lib/api")>()),
  apiUrl: (path: string) => `https://api.test${path}`,
  isAuthExpired: () => false,
  redirectToLogin: () => {},
}));

import HostsPanel from "../../src/components/HostsPanel";
import { __resetHostsCache } from "../../src/lib/hosts-store";
import { resetViewCaches } from "../test-support/view-caches";

const HOSTS = [
  { hostId: "whost_amy", osnProfileId: "usr_amy", handle: "amy", role: "owner", createdAt: 0 },
  {
    hostId: "whost_max",
    osnProfileId: "usr_max",
    handle: "maximiliana_featherstone",
    role: "helper",
    createdAt: 1,
    runSheetScope: "full",
  },
  { hostId: "whost_jo", osnProfileId: "usr_jo", handle: "jo", role: "helper", createdAt: 2 },
  { hostId: "whost_cy", osnProfileId: "usr_cy", handle: "cy", role: "editor", createdAt: 3 },
];

const VIEWPORTS = [
  { name: "phone", width: 375, height: 812 },
  { name: "desktop", width: 1440, height: 900 },
] as const;
const THEMES = ["dark", "light"] as const;

const shot = (name: string) => `__screenshots__/HostsPanel.scope.browser.test.tsx/${name}.png`;

const contains = (outer: DOMRect, inner: DOMRect) =>
  inner.left >= outer.left - 0.5 &&
  inner.right <= outer.right + 0.5 &&
  inner.top >= outer.top - 0.5 &&
  inner.bottom <= outer.bottom + 0.5;

function showsItsValue(select: HTMLSelectElement): boolean {
  const style = getComputedStyle(select);
  const probe = document.createElement("span");
  probe.style.font = style.font;
  probe.style.letterSpacing = style.letterSpacing;
  probe.style.position = "absolute";
  probe.style.whiteSpace = "pre";
  probe.textContent = select.selectedOptions[0]?.textContent ?? "";
  document.body.append(probe);
  const text = probe.getBoundingClientRect().width;
  probe.remove();
  const inner =
    select.clientWidth -
    Number.parseFloat(style.paddingLeft) -
    Number.parseFloat(style.paddingRight);
  return inner >= text - 0.5;
}

const json = (body: unknown) =>
  new Response(JSON.stringify(body), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  });

beforeEach(() => {
  __resetHostsCache();
  authFetch.mockReset();
  authFetch.mockImplementation(async () =>
    json({ hosts: HOSTS, total: HOSTS.length, peopleLimit: null }),
  );
});

afterEach(() => {
  resetViewCaches();
  for (const d of document.querySelectorAll("dialog[open]")) (d as HTMLDialogElement).close();
  cleanup();
  delete document.documentElement.dataset.theme;
});

function renderPanel() {
  render(() => (
    <div class="bg-bg text-text @container/panel" style={{ padding: "16px" }}>
      <HostsPanel weddingId="wed_1" callerRole="owner" />
    </div>
  ));
}

describe("a helper's run-sheet scope, painted", () => {
  for (const viewport of VIEWPORTS) {
    for (const theme of THEMES) {
      it(`keeps both dropdowns and Remove inside each helper's row, and the question on screen — ${viewport.name}, ${theme}`, async () => {
        await page.viewport(viewport.width, viewport.height);
        document.documentElement.dataset.theme = theme;
        renderPanel();
        const scope = (await screen.findByRole("combobox", {
          name: "What @maximiliana_featherstone sees on the run sheet",
        })) as HTMLSelectElement;
        expect(scope.value).toBe("full");

        for (const handle of ["@maximiliana_featherstone", "@jo"]) {
          const row = screen.getByText(handle).closest("li")!;
          const box = row.getBoundingClientRect();
          for (const part of row.querySelectorAll("select, button, span, label")) {
            if (part.getClientRects().length === 0) continue;
            expect(
              contains(box, part.getBoundingClientRect()),
              `${part.getAttribute("aria-label") || part.textContent} inside ${handle}'s row`,
            ).toBe(true);
          }
          for (const select of row.querySelectorAll("select")) {
            expect(
              showsItsValue(select),
              `${select.getAttribute("aria-label")} shows its value`,
            ).toBe(true);
          }
        }
        expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(viewport.width);
        screen.getByText("@maximiliana_featherstone").closest("ul")!.scrollIntoView({
          block: "center",
        });
        await page.screenshot({ path: shot(`rows-${viewport.name}-${theme}`) });

        const jo = screen.getByRole("combobox", { name: "What @jo sees on the run sheet" });
        fireEvent.change(jo, { target: { value: "full" } });
        const dialog = await screen.findByRole("dialog");
        await Promise.all(dialog.getAnimations({ subtree: true }).map((a) => a.finished));
        const frame = dialog.getBoundingClientRect();
        const screenBox = new DOMRect(0, 0, viewport.width, viewport.height);
        expect(contains(screenBox, frame), "the question inside the screen").toBe(true);
        const confirm = within(dialog).getByRole("button", {
          name: "Yes, show the whole run sheet",
        });
        expect(contains(frame, confirm.getBoundingClientRect())).toBe(true);
        await page.screenshot({ path: shot(`confirm-${viewport.name}-${theme}`) });

        expect(authFetch).toHaveBeenCalledTimes(1);
        fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
        await waitFor(() => expect((jo as HTMLSelectElement).value).toBe("own"));
      });
    }
  }
});

describe("a helper's run-sheet scope, from the keyboard", () => {
  it("keeps focus on the select through the narrowing one key press sends, and ignores a key while it is out", async () => {
    await page.viewport(1440, 900);
    const puts: unknown[] = [];
    let answer: () => void = () => {};
    authFetch.mockImplementation(async (_url: string, init?: RequestInit) => {
      if (init?.method !== "PUT") {
        return json({ hosts: HOSTS, total: HOSTS.length, peopleLimit: null });
      }
      puts.push(JSON.parse(String(init.body)));
      const host = { osnProfileId: "usr_max", role: "helper", runSheetScope: "own" };
      return new Promise<Response>((resolve) => (answer = () => resolve(json({ host }))));
    });
    renderPanel();
    const scope = (await screen.findByRole("combobox", {
      name: "What @maximiliana_featherstone sees on the run sheet",
    })) as HTMLSelectElement;
    expect(scope.value).toBe("full");
    const picks: string[] = [];
    scope.parentElement!.addEventListener("change", () => picks.push(scope.value), {
      capture: true,
    });
    scope.focus();

    await userEvent.keyboard("t");
    await waitFor(() => expect(puts).toEqual([{ scope: "own" }]));
    expect(document.activeElement).toBe(scope);
    expect(scope.getAttribute("aria-busy")).toBe("true");

    await userEvent.keyboard("t");
    await waitFor(() => expect(picks).toEqual(["own", "full"]));
    expect(scope.value).toBe("own");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(document.activeElement).toBe(scope);

    answer();
    await waitFor(() => expect(scope.hasAttribute("aria-busy")).toBe(false));
    expect(document.activeElement).toBe(scope);
    expect(scope.value).toBe("own");
    expect(puts).toHaveLength(1);
    await page.screenshot({ path: shot("keyboard-narrowed") });
  });
});
