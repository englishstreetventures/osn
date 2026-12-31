import { cleanup, fireEvent, render, screen, waitFor } from "@tools/solid-testing";
import "@testing-library/jest-dom/vitest";
import { afterEach, describe, expect, it, vi } from "vitest";

import ProfileMenu from "../../src/components/ProfileMenu";

const SESSION = {
  osnProfileId: "usr_1",
  email: "hello@acme.test",
  handle: "acme",
  displayName: "Acme Florals",
  avatarUrl: null,
  expiresAt: "2099-01-01T00:00:00Z",
};

function openMenu() {
  const trigger = screen.getByRole("button", { name: /account menu/i });
  fireEvent.pointerDown(trigger, { button: 0 });
  fireEvent.pointerUp(trigger, { button: 0 });
  fireEvent.click(trigger);
}

describe("ProfileMenu", () => {
  afterEach(() => {
    cleanup();
    localStorage.clear();
  });

  it("ends the open menu on the build's version, which the keyboard passes by", async () => {
    vi.stubEnv("PUBLIC_BUILD_SHA", "0123456789abcdef0123456789abcdef01234567");
    try {
      render(() => <ProfileMenu session={SESSION} onSignOut={() => {}} />);
      openMenu();
      const line = await screen.findByText("Version 0123456");
      expect(line.getAttribute("translate")).toBe("no");
      expect(line.closest("[role='menuitem']")).toBeNull();
      expect(line.hasAttribute("tabindex")).toBe(false);
      const drawn = [...screen.getByRole("menu").children].filter(
        (el) => !el.hasAttribute("data-focus-trap"),
      );
      expect(drawn.at(-1)).toBe(line);
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("reads a commit with spaces around it, and spaces alone as no commit", async () => {
    try {
      vi.stubEnv("PUBLIC_BUILD_SHA", "  0123456789abcdef  ");
      const first = render(() => <ProfileMenu session={SESSION} onSignOut={() => {}} />);
      openMenu();
      expect(await screen.findByText("Version 0123456")).toBeTruthy();
      first.unmount();
      vi.stubEnv("PUBLIC_BUILD_SHA", "   ");
      render(() => <ProfileMenu session={SESSION} onSignOut={() => {}} />);
      openMenu();
      expect(await screen.findByText("Version local")).toBeTruthy();
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("tells the page that a press on Help may follow, by pointer and by keyboard", () => {
    const onHelpNear = vi.fn();
    render(() => (
      <ProfileMenu
        session={SESSION}
        onHelp={() => {}}
        onHelpNear={onHelpNear}
        onSignOut={() => {}}
      />
    ));
    openMenu();
    const row = () => screen.getByRole("menuitem", { name: /^Help/ });
    expect(onHelpNear).not.toHaveBeenCalled();
    fireEvent.pointerEnter(row());
    expect(onHelpNear).toHaveBeenCalledTimes(1);
    row().focus();
    expect(onHelpNear).toHaveBeenCalledTimes(2);
  });

  it("falls back to the initial when the avatar image fails to load", () => {
    render(() => (
      <ProfileMenu
        session={{ ...SESSION, avatarUrl: "https://avatars.test/menu.png" }}
        onSignOut={() => {}}
      />
    ));
    const trigger = screen.getByRole("button", { name: /account menu/i });
    fireEvent.error(trigger.querySelector("img")!);
    expect(trigger.querySelector("img")).toBeNull();
    expect(trigger.textContent).toBe("A");
  });

  it("refuses a non-https avatar URL and falls back to the initial", () => {
    for (const avatarUrl of ["http://cdn.test/a.png", "javascript:alert(1)", "not a url"]) {
      const { unmount } = render(() => (
        <ProfileMenu session={{ ...SESSION, avatarUrl }} onSignOut={() => {}} />
      ));
      const trigger = screen.getByRole("button", { name: /account menu/i });
      expect({ avatarUrl, img: trigger.querySelector("img") }).toEqual({ avatarUrl, img: null });
      expect(trigger.textContent).toBe("A");
      unmount();
    }
  });

  it("asks for the avatar image without saying which page asked", () => {
    render(() => (
      <ProfileMenu
        session={{ ...SESSION, avatarUrl: "https://avatars.test/referrer.png" }}
        onSignOut={() => {}}
      />
    ));
    const img = screen.getByRole("button", { name: /account menu/i }).querySelector("img");
    expect(img).toHaveAttribute("referrerpolicy", "no-referrer");
  });

  it("names the signed-in account, so two accounts can be told apart", async () => {
    render(() => <ProfileMenu session={SESSION} onSignOut={() => {}} />);
    openMenu();
    await waitFor(() => expect(screen.getByText("Acme Florals")).toBeInTheDocument());
    expect(screen.getByText("@acme")).toBeInTheDocument();
  });

  it("offers all three theme states, not just the two visible ones", async () => {
    render(() => <ProfileMenu session={SESSION} onSignOut={() => {}} />);
    openMenu();
    await waitFor(() =>
      expect(screen.getByRole("menuitemradio", { name: /system/i })).toBeInTheDocument(),
    );
    for (const name of [/system/i, /light/i, /dark/i]) {
      expect(screen.getByRole("menuitemradio", { name })).toBeInTheDocument();
    }
  });

  it("writes the chosen theme onto the document and remembers it", async () => {
    render(() => <ProfileMenu session={SESSION} onSignOut={() => {}} />);
    openMenu();
    await waitFor(() => screen.getByRole("menuitemradio", { name: /light/i }));

    const light = screen.getByRole("menuitemradio", { name: /light/i });
    fireEvent.pointerDown(light, { button: 0 });
    fireEvent.pointerUp(light, { button: 0 });
    fireEvent.click(light);

    await waitFor(() => expect(document.documentElement.getAttribute("data-theme")).toBe("light"));
    expect(localStorage.getItem("cire.vendor.theme")).toBe("light");
  });

  it("stays open when a theme is chosen, so the next can be compared", async () => {
    render(() => <ProfileMenu session={SESSION} onSignOut={() => {}} />);
    openMenu();
    await screen.findByRole("menuitemradio", { name: /dark/i });
    const trigger = () => screen.getByRole("button", { name: /account menu/i, hidden: true });
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      for (const name of [/dark/i, /light/i]) {
        const row = screen.getByRole("menuitemradio", { name });
        fireEvent.pointerDown(row, { button: 0 });
        fireEvent.pointerUp(row, { button: 0 });
        fireEvent.click(row);
        vi.advanceTimersByTime(100);
        expect(trigger()).toHaveAttribute("aria-expanded", "true");
        expect(screen.getByRole("menuitemradio", { name })).toHaveAttribute("aria-checked", "true");
      }
    } finally {
      vi.useRealTimers();
    }
  });

  it("links account management out to musubi in a new tab, without an opener", async () => {
    render(() => <ProfileMenu session={SESSION} onSignOut={() => {}} />);
    openMenu();
    await waitFor(() => screen.getByRole("menuitem", { name: /account & passkeys/i }));

    const link = screen.getByRole("menuitem", { name: /account & passkeys/i });
    expect(link.tagName).toBe("A");
    expect(link).toHaveAttribute("target", "_blank");
    expect(link.getAttribute("rel")).toContain("noopener");
    expect(link.getAttribute("href")).toContain("/settings");
  });

  it("offers a haptics switch, on by default, and remembers it turned off", async () => {
    render(() => <ProfileMenu session={SESSION} onSignOut={() => {}} />);
    openMenu();
    const row = await screen.findByRole("menuitemcheckbox", { name: /haptics/i });
    expect(row).toHaveAttribute("aria-checked", "true");

    fireEvent.pointerDown(row, { button: 0 });
    fireEvent.pointerUp(row, { button: 0 });
    fireEvent.click(row);

    await waitFor(() => expect(localStorage.getItem("cire.vendor.haptics")).toBe("off"));
  });

  it("stays open when the switch is used, so it can be tried twice", async () => {
    render(() => <ProfileMenu session={SESSION} onSignOut={() => {}} />);
    openMenu();
    const row = () => screen.getByRole("menuitemcheckbox", { name: /haptics/i });
    const trigger = () => screen.getByRole("button", { name: /account menu/i, hidden: true });
    const press = () => {
      fireEvent.pointerDown(row(), { button: 0 });
      fireEvent.pointerUp(row(), { button: 0 });
      fireEvent.click(row());
      vi.advanceTimersByTime(100);
    };
    await screen.findByRole("menuitemcheckbox", { name: /haptics/i });
    const on = row().getAttribute("aria-checked") === "true";

    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      press();
      expect(trigger()).toHaveAttribute("aria-expanded", "true");
      expect(row()).toHaveAttribute("aria-checked", String(!on));
      press();
      expect(trigger()).toHaveAttribute("aria-expanded", "true");
      expect(row()).toHaveAttribute("aria-checked", String(on));
    } finally {
      vi.useRealTimers();
    }
  });
});
