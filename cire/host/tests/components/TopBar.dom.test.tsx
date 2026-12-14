import { cleanup, fireEvent, render, screen } from "@tools/solid-testing";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { WeddingSummary } from "../../src/components/CreateWeddingForm";

vi.mock("../../src/components/PreviewInviteButton", () => ({
  default: (p: { weddingId: string }) => <div data-testid="preview">{p.weddingId}</div>,
}));

import TopBar from "../../src/components/TopBar";
import { ROLE_COPY } from "../../src/lib/wedding-roles";

const SESSION = {
  osnProfileId: "usr_1",
  email: "alex@example.com",
  handle: "alex",
  displayName: "Alex Host",
  avatarUrl: null,
  expiresAt: "2099-01-01T00:00:00Z",
};

const RUTH: WeddingSummary = {
  id: "wed_1",
  slug: "ruth-and-vik",
  displayName: "Ruth & Vik",
  role: "owner",
  entitlements: [],
  guestCap: 100,
};

const MAYA: WeddingSummary = {
  ...RUTH,
  id: "wed_2",
  slug: "maya-and-sol",
  displayName: "Maya & Sol",
};

function mount(opts: { wedding?: WeddingSummary | null; sectionLabel?: string } = {}) {
  const spies = {
    onWedding: vi.fn(),
    onAll: vi.fn(),
    onSecurity: vi.fn(),
    onRemoveData: vi.fn(),
    onSignOut: vi.fn(),
    onOpenPalette: vi.fn(),
  };
  const utils = render(() => (
    <TopBar
      session={SESSION}
      wedding={opts.wedding === undefined ? RUTH : opts.wedding}
      weddings={[RUTH, MAYA]}
      sectionLabel={opts.sectionLabel ?? "All weddings"}
      {...spies}
    />
  ));
  return { ...utils, ...spies };
}

describe("TopBar", () => {
  afterEach(cleanup);

  it("carries the wordmark as the way home, and says so", () => {
    const { onAll } = mount();
    const home = screen.getByRole("button", { name: "Cire — all weddings" });
    expect(home.textContent).toContain("Cire");
    fireEvent.click(home);
    expect(onAll).toHaveBeenCalledOnce();
  });

  it("clears the static boot bar it replaces", () => {
    const boot = document.createElement("header");
    boot.id = "boot-chrome";
    document.body.append(boot);
    mount();
    expect(document.getElementById("boot-chrome")).toBeNull();
  });

  it("names the open wedding through the switcher", () => {
    mount();
    expect(screen.getByRole("button", { name: /switch wedding/i }).textContent).toContain(
      "Ruth & Vik",
    );
  });

  it("badges the caller's role with the reason it matters", () => {
    mount();
    const chip = screen.getByRole("button", {
      name: ROLE_COPY.owner.label,
      description: ROLE_COPY.owner.badgeTitle,
    });
    expect(chip.closest("[data-badge-tip]")).not.toBeNull();
  });

  it("badges a viewer with what to do about it", () => {
    render(() => (
      <TopBar
        session={SESSION}
        wedding={{ ...RUTH, role: "viewer" }}
        weddings={[RUTH]}
        sectionLabel="All weddings"
        onWedding={() => {}}
        onAll={() => {}}
        onSecurity={() => {}}
        onRemoveData={() => {}}
        onSignOut={() => {}}
        onOpenPalette={() => {}}
      />
    ));
    const chip = screen.getByRole("button", {
      name: ROLE_COPY.viewer.label,
      description: ROLE_COPY.viewer.badgeTitle,
    });
    expect(chip.closest("[data-badge-tip]")).not.toBeNull();
  });

  it("falls back to the least privileged badge for a role it does not know", () => {
    render(() => (
      <TopBar
        session={SESSION}
        wedding={{ ...RUTH, role: "planner" as WeddingSummary["role"] }}
        weddings={[RUTH]}
        sectionLabel="All weddings"
        onWedding={() => {}}
        onAll={() => {}}
        onSecurity={() => {}}
        onRemoveData={() => {}}
        onSignOut={() => {}}
        onOpenPalette={() => {}}
      />
    ));
    expect(screen.getByText("Helper")).toBeTruthy();
    expect(screen.queryByTestId("preview")).toBeNull();
  });

  it("badges a helper, and offers them no invite preview", () => {
    render(() => (
      <TopBar
        session={SESSION}
        wedding={{ ...RUTH, role: "helper" }}
        weddings={[RUTH]}
        sectionLabel="All weddings"
        onWedding={() => {}}
        onAll={() => {}}
        onSecurity={() => {}}
        onRemoveData={() => {}}
        onSignOut={() => {}}
        onOpenPalette={() => {}}
      />
    ));
    expect(screen.getByText("Helper")).toBeTruthy();
    expect(screen.queryByTestId("preview")).toBeNull();
  });

  it("still offers the invite preview to a viewer, whose reads the API allows", () => {
    render(() => (
      <TopBar
        session={SESSION}
        wedding={{ ...RUTH, role: "viewer" }}
        weddings={[RUTH]}
        sectionLabel="All weddings"
        onWedding={() => {}}
        onAll={() => {}}
        onSecurity={() => {}}
        onRemoveData={() => {}}
        onSignOut={() => {}}
        onOpenPalette={() => {}}
      />
    ));
    expect(screen.getByText("Viewer")).toBeTruthy();
    expect(screen.getByTestId("preview")).toBeTruthy();
  });

  it("opens the palette, and advertises its shortcut", () => {
    const { onOpenPalette } = mount();
    const search = screen.getByRole("button", { name: /search and jump to/i });
    expect(search.getAttribute("aria-keyshortcuts")).toBe("Meta+K Control+K");
    fireEvent.click(search);
    expect(onOpenPalette).toHaveBeenCalledOnce();
  });

  it("offers the invite preview for the open wedding", () => {
    mount();
    expect(screen.getByTestId("preview").textContent).toBe("wed_1");
  });

  it("gates the preview on nothing but having a wedding open — no width hides it", () => {
    mount();
    for (
      let node: HTMLElement | null = screen.getByTestId("preview");
      node && node !== document.body;
      node = node.parentElement
    ) {
      const gates = [...node.classList].filter((c) => c === "hidden" || c.endsWith(":hidden"));
      expect(gates).toEqual([]);
    }
  });

  it("routes the account menu's actions", async () => {
    const { onSecurity, onSignOut } = mount();
    const account = screen.getByRole("button", { name: /account menu/i });
    fireEvent.pointerDown(account, { button: 0 });
    fireEvent.pointerUp(await screen.findByText(/security & passkeys/i), { button: 0 });
    expect(onSecurity).toHaveBeenCalledOnce();

    fireEvent.pointerDown(account, { button: 0 });
    fireEvent.pointerUp(await screen.findByText(/sign out/i), { button: 0 });
    expect(onSignOut).toHaveBeenCalledOnce();
  });

  describe("with no wedding open", () => {
    it("names the section instead of switching weddings", () => {
      mount({ wedding: null, sectionLabel: "Security" });
      expect(screen.getByText("Security")).toBeTruthy();
      expect(screen.queryByRole("button", { name: /switch wedding/i })).toBeNull();
    });

    it("drops the role badge and the preview, keeping the palette and account", () => {
      mount({ wedding: null });
      expect(screen.queryByTestId("preview")).toBeNull();
      expect(screen.queryByText(/you (own|created) this wedding/i)).toBeNull();
      expect(screen.getByRole("button", { name: /search and jump to/i })).toBeTruthy();
      expect(screen.getByRole("button", { name: /account menu/i })).toBeTruthy();
    });

    it("still goes home from the wordmark", () => {
      const { onAll } = mount({ wedding: null });
      fireEvent.click(screen.getByRole("button", { name: "Cire — all weddings" }));
      expect(onAll).toHaveBeenCalledOnce();
    });
  });
});
