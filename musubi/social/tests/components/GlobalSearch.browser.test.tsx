import { MemoryRouter, Route } from "@solidjs/router";
import { cleanup, render, screen, waitFor } from "@solidjs/testing-library";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";

import "../../src/App.css";

const mocks = vi.hoisted(() => ({
  search: vi.fn(),
  sendConnectionRequest: vi.fn(),
  acceptConnection: vi.fn(),
}));

vi.mock("../../src/lib/api", () => ({
  graphClient: {
    sendConnectionRequest: mocks.sendConnectionRequest,
    acceptConnection: mocks.acceptConnection,
  },
  orgClient: {},
  recommendationClient: { search: mocks.search },
}));

import { GlobalSearch } from "../../src/components/GlobalSearch";

function renderSearch() {
  render(() => (
    <MemoryRouter>
      <Route
        path="/"
        component={() => (
          <div class="w-60">
            <GlobalSearch />
            <button type="button" class="mt-96">
              Elsewhere
            </button>
          </div>
        )}
      />
      <Route path="/organisations/:handle" component={() => <h1>Organisation page</h1>} />
    </MemoryRouter>
  ));
}

async function search(text: string) {
  await userEvent.fill(screen.getByRole("combobox"), text);
  return waitFor(() => screen.getByRole("option"), { timeout: 2000 });
}

beforeEach(() => {
  mocks.sendConnectionRequest.mockResolvedValue({ ok: true });
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("<GlobalSearch /> under a real pointer", () => {
  it("opens an organisation when its option is clicked", async () => {
    mocks.search.mockResolvedValue({
      people: [],
      organisations: [{ handle: "acme", name: "Acme Inc", avatarUrl: null, isMember: false }],
    });
    renderSearch();

    await userEvent.click(await search("acme"));

    expect(
      await waitFor(() => screen.getByRole("heading", { name: "Organisation page" })),
    ).toBeDefined();
  });

  it("connects to a person when their option is clicked, and keeps focus in the field", async () => {
    mocks.search.mockResolvedValue({
      people: [{ handle: "alice", displayName: null, avatarUrl: null, connectionStatus: "none" }],
      organisations: [],
    });
    renderSearch();

    await userEvent.click(await search("ali"));

    await waitFor(() => screen.getByText("Requested"));
    expect(mocks.sendConnectionRequest).toHaveBeenCalledTimes(1);
    expect(mocks.sendConnectionRequest).toHaveBeenCalledWith("alice");
    expect(document.activeElement).toBe(screen.getByRole("combobox"));
  });

  it("still closes the results on a click outside them", async () => {
    mocks.search.mockResolvedValue({
      people: [{ handle: "alice", displayName: null, avatarUrl: null, connectionStatus: "none" }],
      organisations: [],
    });
    renderSearch();
    await search("ali");

    await userEvent.click(screen.getByRole("button", { name: "Elsewhere" }));

    await waitFor(() => expect(screen.queryByRole("listbox")).toBeNull());
    expect(mocks.sendConnectionRequest).not.toHaveBeenCalled();
  });

  it.each(["light", "dark"])(
    "draws the results as a floating panel, as the rail's menus are (%s)",
    async (theme) => {
      document.documentElement.classList.toggle("dark", theme === "dark");
      mocks.search.mockResolvedValue({
        people: [
          { handle: "alice", displayName: "Alice", avatarUrl: null, connectionStatus: "none" },
        ],
        organisations: [{ handle: "acme", name: "Acme Inc", avatarUrl: null, isMember: false }],
      });
      renderSearch();
      await userEvent.fill(screen.getByRole("combobox"), "a");
      const listbox = await waitFor(() => screen.getByRole("listbox"), { timeout: 2000 });
      await waitFor(() => expect(screen.getAllByRole("option")).toHaveLength(2));
      const panel = getComputedStyle(listbox.parentElement!);
      const root = getComputedStyle(document.documentElement);

      expect(panel.borderTopLeftRadius).toBe(root.getPropertyValue("--radius").trim());
      const probe = document.createElement("div");
      probe.style.backgroundColor = "var(--popover)";
      document.body.append(probe);
      expect(panel.backgroundColor).toBe(getComputedStyle(probe).backgroundColor);
      probe.remove();
      await page.screenshot({
        path: `../../../../e2e-artifacts/musubi-shell/search-panel-${theme}.png`,
      });
      document.documentElement.classList.remove("dark");
    },
  );

  it("keeps a refusal naming the longest handle inside the panel", async () => {
    await page.viewport(1440, 900);
    const handle = "a".repeat(30);
    mocks.search.mockResolvedValue({
      people: [
        { handle, displayName: null, avatarUrl: null, connectionStatus: "pending_received" },
      ],
      organisations: [],
    });
    mocks.acceptConnection.mockRejectedValue(
      Object.assign(new Error("PLANTED"), { status: 429, code: "rate_limited" }),
    );
    renderSearch();
    await userEvent.click(await search("aaa"));

    const alert = await waitFor(() => screen.getByRole("alert"), { timeout: 2000 });
    expect(alert.textContent).toContain(`Couldn't accept @${handle}'s request.`);
    const panel = screen.getByRole("listbox").parentElement!.getBoundingClientRect();
    const words = document.createRange();
    words.selectNodeContents(alert);
    const rightmost = Math.max(...[...words.getClientRects()].map((rect) => rect.right));
    expect(rightmost).toBeLessThanOrEqual(panel.right);
    expect(alert.getBoundingClientRect().right).toBeLessThanOrEqual(panel.right);
  });
});
