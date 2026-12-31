import { cleanup, fireEvent, render, screen } from "@tools/solid-testing";
import { createSignal, flush } from "solid-js";
import { afterEach, describe, expect, it, vi } from "vitest";

import ProfileMenu from "../../src/components/ProfileMenu";

const SESSION = {
  osnProfileId: "usr_1",
  email: "alex@example.com",
  handle: "alex",
  displayName: "Alex Host",
  avatarUrl: null,
  expiresAt: "2099-01-01T00:00:00Z",
};

function openMenu() {
  fireEvent.pointerDown(screen.getByRole("button", { name: /account menu/i }), { button: 0 });
}

describe("ProfileMenu", () => {
  afterEach(cleanup);

  it("shows no Help, and no mark on its button, while Help is closed", () => {
    render(() => (
      <ProfileMenu
        session={SESSION}
        unreadAnswers={2}
        onSecurity={() => {}}
        onRemoveData={() => {}}
        onSignOut={() => {}}
      />
    ));
    expect(screen.getByRole("button", { name: "Account menu" }).textContent).toBe("A");
    openMenu();
    expect(screen.queryByRole("menuitem", { name: /help/i })).toBeNull();
  });

  it("opens Help from the row above Security, and says how many answers wait", () => {
    const [unread, setUnread] = createSignal(0);
    const onHelp = vi.fn();
    render(() => (
      <ProfileMenu
        session={SESSION}
        onHelp={onHelp}
        unreadAnswers={unread()}
        onSecurity={() => {}}
        onRemoveData={() => {}}
        onSignOut={() => {}}
      />
    ));
    expect(screen.getByRole("button", { name: "Account menu" }).textContent).toBe("A");
    setUnread(1);
    flush();
    expect(screen.getByRole("button", { name: "Account menu, 1 unread answer" })).toBeTruthy();
    setUnread(2);
    flush();
    expect(screen.getByRole("button", { name: "Account menu, 2 unread answers" })).toBeTruthy();
    openMenu();
    const rows = screen.getAllByRole("menuitem").map((row) => row.textContent);
    expect(rows[0]).toMatch(/^Help\s*2 unread answers$/);
    expect(rows[1]).toBe("Security & passkeys");
    fireEvent.click(screen.getByRole("menuitem", { name: /^Help/ }));
    expect(onHelp).toHaveBeenCalledTimes(1);
  });

  it("tells the page that a press on Help may follow, by pointer and by keyboard", () => {
    const onHelpNear = vi.fn();
    render(() => (
      <ProfileMenu
        session={SESSION}
        onHelp={() => {}}
        onHelpNear={onHelpNear}
        onSecurity={() => {}}
        onRemoveData={() => {}}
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

  it("renders an initial from the display name when there is no avatar image", () => {
    render(() => (
      <ProfileMenu
        session={SESSION}
        onSecurity={() => {}}
        onRemoveData={() => {}}
        onSignOut={() => {}}
      />
    ));
    const trigger = screen.getByRole("button", { name: /account menu/i });
    expect(trigger.textContent).toBe("A");
    expect(trigger.querySelector("img")).toBeNull();
  });

  it("renders the avatar image when the session carries one", () => {
    render(() => (
      <ProfileMenu
        session={{ ...SESSION, avatarUrl: "https://cdn.test/alex.png" }}
        onSecurity={() => {}}
        onRemoveData={() => {}}
        onSignOut={() => {}}
      />
    ));
    const img = screen
      .getByRole("button", { name: /account menu/i })
      .querySelector("img") as HTMLImageElement;
    expect(img).toBeTruthy();
    expect(img.src).toBe("https://cdn.test/alex.png");
  });

  it("asks for the avatar image without saying which page asked", () => {
    render(() => (
      <ProfileMenu
        session={{ ...SESSION, avatarUrl: "https://cdn.test/referrer.png" }}
        onSecurity={() => {}}
        onRemoveData={() => {}}
        onSignOut={() => {}}
      />
    ));
    const img = screen.getByRole("button", { name: /account menu/i }).querySelector("img");
    expect(img?.getAttribute("referrerpolicy")).toBe("no-referrer");
  });

  it("falls back to the initial when the avatar image fails to load", () => {
    render(() => (
      <ProfileMenu
        session={{ ...SESSION, avatarUrl: "https://avatars.test/alex.png" }}
        onSecurity={() => {}}
        onRemoveData={() => {}}
        onSignOut={() => {}}
      />
    ));
    const trigger = screen.getByRole("button", { name: /account menu/i });
    fireEvent.error(trigger.querySelector("img")!);
    expect(trigger.querySelector("img")).toBeNull();
    expect(trigger.textContent).toBe("A");
  });

  it("tries a new avatar URL after an earlier one failed", () => {
    const [avatarUrl, setAvatarUrl] = createSignal("https://avatars.test/old.png");
    render(() => (
      <ProfileMenu
        session={{ ...SESSION, avatarUrl: avatarUrl() }}
        onSecurity={() => {}}
        onRemoveData={() => {}}
        onSignOut={() => {}}
      />
    ));
    const trigger = screen.getByRole("button", { name: /account menu/i });
    fireEvent.error(trigger.querySelector("img")!);
    expect(trigger.querySelector("img")).toBeNull();

    setAvatarUrl("https://avatars.test/new.png");
    flush();
    const img = trigger.querySelector("img") as HTMLImageElement;
    expect(img.src).toBe("https://avatars.test/new.png");
  });

  it("refuses a non-https avatar URL and falls back to the initial", () => {
    for (const avatarUrl of ["http://cdn.test/alex.png", "javascript:alert(1)", "not a url"]) {
      const { unmount } = render(() => (
        <ProfileMenu
          session={{ ...SESSION, avatarUrl }}
          onSecurity={() => {}}
          onRemoveData={() => {}}
          onSignOut={() => {}}
        />
      ));
      const trigger = screen.getByRole("button", { name: /account menu/i });
      expect(trigger.querySelector("img")).toBeNull();
      expect(trigger.textContent).toBe("A");
      unmount();
    }
  });

  it("ends the open menu on the build's version, which the keyboard passes by", async () => {
    vi.stubEnv("PUBLIC_BUILD_SHA", "0123456789abcdef0123456789abcdef01234567");
    try {
      render(() => (
        <ProfileMenu
          session={SESSION}
          onSecurity={() => {}}
          onRemoveData={() => {}}
          onSignOut={() => {}}
        />
      ));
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
      const first = render(() => (
        <ProfileMenu
          session={SESSION}
          onSecurity={() => {}}
          onRemoveData={() => {}}
          onSignOut={() => {}}
        />
      ));
      openMenu();
      expect(await screen.findByText("Version 0123456")).toBeTruthy();
      first.unmount();
      vi.stubEnv("PUBLIC_BUILD_SHA", "   ");
      render(() => (
        <ProfileMenu
          session={SESSION}
          onSecurity={() => {}}
          onRemoveData={() => {}}
          onSignOut={() => {}}
        />
      ));
      openMenu();
      expect(await screen.findByText("Version local")).toBeTruthy();
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("says a build made from no commit is local", async () => {
    vi.stubEnv("PUBLIC_BUILD_SHA", "");
    try {
      render(() => (
        <ProfileMenu
          session={SESSION}
          onSecurity={() => {}}
          onRemoveData={() => {}}
          onSignOut={() => {}}
        />
      ));
      openMenu();
      expect(await screen.findByText("Version local")).toBeTruthy();
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("names the account (display name + handle) at the top of the open menu", async () => {
    render(() => (
      <ProfileMenu
        session={SESSION}
        onSecurity={() => {}}
        onRemoveData={() => {}}
        onSignOut={() => {}}
      />
    ));
    openMenu();
    expect(await screen.findByText("Alex Host")).toBeTruthy();
    expect(screen.getByText("@alex")).toBeTruthy();
  });

  it("renders the loading/absent-session fallbacks without crashing", async () => {
    render(() => (
      <ProfileMenu
        session={null}
        onSecurity={() => {}}
        onRemoveData={() => {}}
        onSignOut={() => {}}
      />
    ));
    expect(screen.getByRole("button", { name: /account menu/i }).textContent).toBe("Y");
    openMenu();
    expect(await screen.findByText("Your account")).toBeTruthy();
    expect(screen.queryByText(/@/)).toBeNull();
  });

  it("shows the email as the detail line when the account has no handle", async () => {
    render(() => (
      <ProfileMenu
        session={{ ...SESSION, handle: null }}
        onSecurity={() => {}}
        onRemoveData={() => {}}
        onSignOut={() => {}}
      />
    ));
    openMenu();
    expect(await screen.findByText("Alex Host")).toBeTruthy();
    expect(screen.getByText("alex@example.com")).toBeTruthy();
    expect(screen.queryByText(/@alex$/)).toBeNull();
  });

  it("renders no detail line when there is nothing beyond the display name", async () => {
    render(() => (
      <ProfileMenu
        session={{ ...SESSION, handle: null, email: null }}
        onSecurity={() => {}}
        onRemoveData={() => {}}
        onSignOut={() => {}}
      />
    ));
    openMenu();
    const name = await screen.findByText("Alex Host");
    expect(name.parentElement?.querySelectorAll("span")).toHaveLength(1);
  });

  it("falls back to the handle as the primary line (no duplicate detail row)", async () => {
    render(() => (
      <ProfileMenu
        session={{ ...SESSION, displayName: null }}
        onSecurity={() => {}}
        onRemoveData={() => {}}
        onSignOut={() => {}}
      />
    ));
    openMenu();
    expect(await screen.findByText("alex")).toBeTruthy();
    expect(screen.queryByText("@alex")).toBeNull();
    expect(screen.getByText("alex@example.com")).toBeTruthy();
  });

  it("selecting Security & passkeys fires onSecurity", async () => {
    const onSecurity = vi.fn();
    render(() => (
      <ProfileMenu
        session={SESSION}
        onSecurity={onSecurity}
        onRemoveData={() => {}}
        onSignOut={() => {}}
      />
    ));
    openMenu();
    fireEvent.click(await screen.findByText(/Security & passkeys/i));
    expect(onSecurity).toHaveBeenCalledOnce();
  });

  it("selecting Sign out fires onSignOut", async () => {
    const onSignOut = vi.fn();
    render(() => (
      <ProfileMenu
        session={SESSION}
        onSecurity={() => {}}
        onRemoveData={() => {}}
        onSignOut={onSignOut}
      />
    ));
    openMenu();
    fireEvent.click(await screen.findByText(/Sign out/i));
    expect(onSignOut).toHaveBeenCalledOnce();
  });

  it("chooses the theme from its radio rows, and stays open to compare", async () => {
    const { themePreference, setThemePreference } = await import("../../src/lib/preferences");
    setThemePreference("system");
    render(() => (
      <ProfileMenu
        session={SESSION}
        onSecurity={() => {}}
        onRemoveData={() => {}}
        onSignOut={() => {}}
      />
    ));
    openMenu();
    const dark = await screen.findByRole("menuitemradio", { name: "Dark" });
    expect(screen.getByRole("menuitemradio", { name: "System" }).getAttribute("aria-checked")).toBe(
      "true",
    );
    fireEvent.click(dark);
    expect(themePreference()).toBe("dark");
    expect(dark.getAttribute("aria-checked")).toBe("true");
    expect(screen.getByRole("menu")).toBeTruthy();
    setThemePreference("system");
  });
});
