// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from "@tools/solid-testing";
import { createSignal, flush } from "solid-js";
import { afterEach, describe, expect, it, vi } from "vitest";

import ProfileMenu from "../../src/components/ProfileMenu";

/**
 * ProfileMenu is the masthead's account affordance: an avatar trigger opening
 * the account-scoped actions (security, sign out) with the signed-in identity
 * named at the top. Kobalte's menu trigger opens on pointerdown and its items
 * select on pointerup — the interactions below mirror that.
 */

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
    // The image's host learns the organiser's address from the request, and
    // nothing more: no Referer names the wedding page it was drawn on.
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
    // A dead link, or a response that is not an image, fires `error` — the
    // circle shows the initial rather than nothing.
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
    // The `picture` claim is unvalidated upstream — the sink enforces https.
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
      // The menu's focus-trap sentinels are not part of what it draws.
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
    // useAuth().session is a Resource: undefined while the probe is in flight,
    // null when signed out — the masthead renders through both on every load.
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
    // The identity header holds only the primary line — no sibling detail span.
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
    // The secondary line is the email, never a repeat of the primary line.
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
    fireEvent.pointerUp(await screen.findByText(/Security & passkeys/i), { button: 0 });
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
    fireEvent.pointerUp(await screen.findByText(/Sign out/i), { button: 0 });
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
    fireEvent.pointerUp(dark, { button: 0 });
    expect(themePreference()).toBe("dark");
    expect(dark.getAttribute("aria-checked")).toBe("true");
    expect(screen.getByRole("menu")).toBeTruthy();
    setThemePreference("system");
  });
});
