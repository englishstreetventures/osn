import { cleanup, fireEvent, render, screen, waitFor } from "@solidjs/testing-library";
import "@testing-library/jest-dom/vitest";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import TopBar from "../../src/components/TopBar";
import "../../src/components/ProfileMenu";
import ViewTabs from "../../src/components/ViewTabs";

const session = {
  displayName: "Acme Florals",
  handle: "acme",
  email: "hello@acme.test",
} as never;

beforeEach(() => {
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("ViewTabs", () => {
  it("names both views and marks only the open one as current", () => {
    render(() => <ViewTabs value="listings" onChange={() => {}} />);
    expect(screen.getByRole("button", { name: "Listings" })).toHaveAttribute(
      "aria-current",
      "page",
    );
    expect(screen.getByRole("button", { name: "Enquiries" })).not.toHaveAttribute("aria-current");
  });

  it("reports the view that was picked", () => {
    const onChange = vi.fn();
    render(() => <ViewTabs value="listings" onChange={onChange} />);
    fireEvent.click(screen.getByRole("button", { name: "Enquiries" }));
    expect(onChange).toHaveBeenCalledWith("enquiries");
  });
});

describe("TopBar", () => {
  it("removes the boot chrome once the real bar exists", () => {
    const boot = document.createElement("header");
    boot.id = "boot-chrome";
    document.body.append(boot);

    render(() => (
      <TopBar
        session={session}
        view="listings"
        onView={() => {}}
        onHome={() => {}}
        onSignOut={() => {}}
      />
    ));

    expect(document.getElementById("boot-chrome")).toBeNull();
  });

  it("takes the wordmark home", () => {
    const onHome = vi.fn();
    render(() => (
      <TopBar
        session={session}
        view="enquiries"
        onView={() => {}}
        onHome={onHome}
        onSignOut={() => {}}
      />
    ));
    fireEvent.click(screen.getByRole("button", { name: /cire — your listings/i }));
    expect(onHome).toHaveBeenCalled();
  });

  const CHUNK = { timeout: 4000 };

  const renderBar = (onSignOut = () => {}) =>
    render(() => (
      <TopBar
        session={session}
        view="listings"
        onView={() => {}}
        onHome={() => {}}
        onSignOut={onSignOut}
      />
    ));

  it("does not pull Kobalte onto the first frame", () => {
    renderBar();
    const trigger = screen.getByRole("button", { name: /account menu/i });
    expect(trigger).not.toHaveAttribute("aria-expanded");
  });

  it("names the placeholder, so the wait is not a mystery to a screen reader", () => {
    renderBar();
    const trigger = screen.getByRole("button", { name: /account menu/i });
    expect(trigger).toHaveAttribute("aria-haspopup", "menu");
    expect(trigger.tagName).toBe("BUTTON");
  });

  it("shows the same avatar before and after the swap, so nothing flashes", async () => {
    renderBar();
    const before = screen.getByRole("button", { name: /account menu/i });
    expect(before.textContent).toBe("A");
    const boxBefore = before.className;

    fireEvent.pointerEnter(before);

    await waitFor(
      () =>
        expect(screen.getByRole("button", { name: /account menu/i })).toHaveAttribute(
          "aria-expanded",
        ),
      CHUNK,
    );
    const after = screen.getByRole("button", { name: /account menu/i });
    expect(after.textContent).toBe("A");
    expect(after.className).toBe(boxBefore);
  });

  it("keeps showing the initial across the swap once the avatar has failed to load", async () => {
    render(() => (
      <TopBar
        session={{ ...(session as object), avatarUrl: "https://avatars.test/swap.png" } as never}
        view="listings"
        onView={() => {}}
        onHome={() => {}}
        onSignOut={() => {}}
      />
    ));
    const before = screen.getByRole("button", { name: /account menu/i });
    fireEvent.error(before.querySelector("img")!);
    expect(before.querySelector("img")).toBeNull();

    fireEvent.pointerEnter(before);
    await waitFor(
      () =>
        expect(screen.getByRole("button", { name: /account menu/i })).toHaveAttribute(
          "aria-expanded",
        ),
      CHUNK,
    );
    const after = screen.getByRole("button", { name: /account menu/i });
    expect(after.querySelector("img")).toBeNull();
    expect(after.textContent).toBe("A");
  });

  it("loads the menu on focus, before a click can arrive", async () => {
    renderBar();
    fireEvent.focus(screen.getByRole("button", { name: /account menu/i }));
    await waitFor(
      () =>
        expect(screen.getByRole("button", { name: /account menu/i })).toHaveAttribute(
          "aria-expanded",
        ),
      CHUNK,
    );
  });

  it("leaves the menu closed when it was merely warmed, not pressed", async () => {
    renderBar();
    fireEvent.pointerEnter(screen.getByRole("button", { name: /account menu/i }));

    await waitFor(
      () =>
        expect(screen.getByRole("button", { name: /account menu/i })).toHaveAttribute(
          "aria-expanded",
        ),
      CHUNK,
    );
    expect(screen.getByRole("button", { name: /account menu/i })).toHaveAttribute(
      "aria-expanded",
      "false",
    );
    expect(screen.queryByRole("menuitem", { name: /sign out/i })).not.toBeInTheDocument();
  });

  it("signs out through the loaded menu", async () => {
    const onSignOut = vi.fn();
    renderBar(onSignOut);
    fireEvent.click(screen.getByRole("button", { name: /account menu/i }));

    const item = await screen.findByRole("menuitem", { name: /sign out/i }, CHUNK);
    fireEvent.pointerDown(item, { button: 0 });
    fireEvent.pointerUp(item, { button: 0 });
    fireEvent.click(item);

    await waitFor(() => expect(onSignOut).toHaveBeenCalled());
  });
});
