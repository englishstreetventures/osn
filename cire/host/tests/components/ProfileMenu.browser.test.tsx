import { contrastRatio, WCAG_TEXT_MIN } from "@cire/theme";
import { cleanup, fireEvent, render, screen, waitFor } from "@tools/solid-testing";
import { afterEach, describe, expect, it } from "vitest";
import { userEvent } from "vitest/browser";

import "../../src/styles/global.css";
import ProfileMenu from "../../src/components/ProfileMenu";
import { backdrop, over } from "../test-support/painted";

const SESSION = {
  osnProfileId: "usr_1",
  email: "alex@example.com",
  handle: "alex",
  displayName: "Alex Host",
  avatarUrl: null,
  expiresAt: "2099-01-01T00:00:00Z",
};

afterEach(() => {
  cleanup();
  delete document.documentElement.dataset.theme;
});

const findTrigger = () => screen.findByRole("button", { name: /account menu/i });

describe("the profile menu's motion", () => {
  it("pops in on open, and on Escape leaves at once with focus on its trigger", async () => {
    render(() => (
      <ProfileMenu
        session={SESSION}
        onSecurity={() => {}}
        onRemoveData={() => {}}
        onSignOut={() => {}}
      />
    ));
    const trigger = await findTrigger();
    fireEvent.pointerDown(trigger, { button: 0 });
    const open = await waitFor(() => screen.getByRole("menu"));
    expect(getComputedStyle(open).animationName).toBe("ui-enter");
    const probe = document.createElement("div");
    probe.style.animationDuration = "var(--dur-fast)";
    document.body.append(probe);
    const fast = getComputedStyle(probe).animationDuration;
    probe.remove();
    expect(getComputedStyle(open).animationDuration).toBe(fast);
    await Promise.all(open.getAnimations().map((a) => a.finished));

    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(open.isConnected).toBe(false));
    await waitFor(() => expect(document.activeElement).toBe(trigger));
  });
});

describe("the profile menu's version line", () => {
  for (const theme of ["light", "dark"] as const) {
    it(`reads at ${WCAG_TEXT_MIN}:1 on the menu, ${theme}`, async () => {
      document.documentElement.dataset.theme = theme;
      render(() => (
        <ProfileMenu
          session={SESSION}
          onSecurity={() => {}}
          onRemoveData={() => {}}
          onSignOut={() => {}}
        />
      ));
      fireEvent.pointerDown(await findTrigger(), { button: 0 });
      const open = await waitFor(() => screen.getByRole("menu"));
      await Promise.all(open.getAnimations().map((a) => a.finished));
      const line = screen.getByText(/^Version /);
      const ground = backdrop(line);
      const ratio = contrastRatio(over(getComputedStyle(line).color, ground), ground)!;
      expect(ratio).toBeGreaterThanOrEqual(WCAG_TEXT_MIN);
    });
  }
});

describe("the profile menu's depth", () => {
  it("floats raised, lit by the inner lip, on the floating shadow, at 10px", async () => {
    render(() => (
      <ProfileMenu
        session={SESSION}
        onSecurity={() => {}}
        onRemoveData={() => {}}
        onSignOut={() => {}}
      />
    ));
    fireEvent.pointerDown(await findTrigger(), { button: 0 });
    const panel = await waitFor(() => screen.getByRole("menu"));
    const style = getComputedStyle(panel);
    const raised = document.createElement("div");
    raised.style.backgroundColor = "var(--surface-raised)";
    document.body.append(raised);
    expect(style.backgroundColor).toBe(getComputedStyle(raised).backgroundColor);
    raised.remove();
    expect(style.borderTopLeftRadius).toBe("10px");
    const shadows = style.boxShadow.split(/,(?![^(]*\))/).map((s) => s.trim());
    expect(shadows.some((s) => s.includes("inset") && s.includes("0px 1px 0px"))).toBe(true);
    expect(shadows.some((s) => s.includes("12px 32px -8px"))).toBe(true);
    await userEvent.keyboard("{Escape}");
  });
});
