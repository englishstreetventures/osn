import { FRAMES } from "@cire/invite-frames";
import { cleanup, fireEvent, render } from "@tools/solid-testing";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { page } from "vitest/browser";

import type { ClaimResult, FamilyMember } from "../../src/components/types";
import { wearFrame } from "../test-support/frame-sheet";
import { LOGIN_PANELS, LoginSection } from "../test-support/login-section";

vi.mock("@shared/rp-auth/solid", () => ({
  AuthProvider: (props: { children: unknown }) => props.children,
  useAuth: () => ({ session: () => null, authFetch: fetch, signIn: () => {} }),
}));

const LONG = "Maximilianafeatherstonehaughwhittingstall";

const inviter: FamilyMember = {
  guestId: "g-max",
  firstName: "Maximiliana",
  lastName: "Featherstonehaugh",
  nickname: null,
  eventIds: ["e1"],
  plusOneAllowed: true,
  plusOneOf: null,
};

function household(members: FamilyMember[]): ClaimResult {
  return {
    publicId: "FEATHER-JOY-RK97",
    familyName: "Featherstonehaugh",
    members,
    events: [],
    rsvps: [],
  };
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function frame(): DOMRect {
  const el = [...document.querySelectorAll<HTMLElement>("[style]")].find(
    (e) => e.style.getPropertyValue("background-color") === "var(--invite-section-bg)",
  )!;
  return el.getBoundingClientRect();
}

function expectInside(section: HTMLElement) {
  const outer = frame();
  const box = section.getBoundingClientRect();
  expect(box.width, "the prompt has no box").toBeGreaterThan(0);
  expect(box.left).toBeGreaterThanOrEqual(outer.left);
  expect(box.right).toBeLessThanOrEqual(outer.right);
  expect(section.scrollWidth, "the prompt's content spills sideways").toBeLessThanOrEqual(
    section.clientWidth,
  );
  for (const el of section.querySelectorAll<HTMLElement>("button, input, p, label, a")) {
    const label = `"${el.textContent ?? el.getAttribute("aria-label")}"`;
    expect(el.getBoundingClientRect().right, `${label} runs past the prompt`).toBeLessThanOrEqual(
      box.right + 0.5,
    );
    expect(el.scrollWidth, `${label} overflows its own box`).toBeLessThanOrEqual(
      el.clientWidth + 1,
    );
  }
  expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(window.innerWidth);
}

describe.each(FRAMES.map(({ id }) => id))(
  "LoginSection (%s) — the plus-one prompt at phone width",
  (frameId) => {
    beforeAll(() => wearFrame(frameId));

    it("keeps the name form inside the panel", async () => {
      await page.viewport(375, 900);
      vi.stubGlobal(
        "fetch",
        vi.fn(() => Promise.resolve(new Response(null, { status: 503 }))),
      );
      const view = render(() => (
        <LoginSection
          apiUrl="https://api.test"
          result={household([inviter])}
          onClaimed={() => {}}
          onPlusOneChange={() => {}}
          layout={LOGIN_PANELS[frameId]}
        />
      ));
      const heading = await view.findByText("Bringing a guest", {}, { timeout: 3000 });
      const section = heading.closest("section") as HTMLElement;
      expect(view.getByLabelText("First name")).toBeTruthy();
      expect(view.getByText("Add guest")).toBeTruthy();
      expectInside(section);
    });

    it("keeps a long name and the removal question inside the panel", async () => {
      await page.viewport(375, 900);
      vi.stubGlobal(
        "fetch",
        vi.fn(() => Promise.resolve(new Response(null, { status: 503 }))),
      );
      const guest: FamilyMember = {
        guestId: "g-guest",
        firstName: LONG,
        lastName: LONG,
        nickname: null,
        eventIds: ["e1"],
        plusOneAllowed: false,
        plusOneOf: "g-max",
      };
      const view = render(() => (
        <LoginSection
          apiUrl="https://api.test"
          result={household([inviter, guest])}
          onClaimed={() => {}}
          onPlusOneChange={() => {}}
          layout={LOGIN_PANELS[frameId]}
        />
      ));
      const heading = await view.findByText("Bringing a guest", {}, { timeout: 3000 });
      const section = heading.closest("section") as HTMLElement;
      expect(section.textContent).toContain(LONG);
      expectInside(section);

      fireEvent.click(view.getByText("Remove"));
      expect(view.getByText("Yes, remove")).toBeTruthy();
      expectInside(section);
    });

    it("draws the name fields' edge from the code field's ink", async () => {
      vi.stubGlobal(
        "fetch",
        vi.fn(() => Promise.resolve(new Response(null, { status: 503 }))),
      );
      const view = render(() => (
        <LoginSection
          apiUrl="https://api.test"
          result={household([inviter])}
          onClaimed={() => {}}
          onPlusOneChange={() => {}}
          layout={LOGIN_PANELS[frameId]}
        />
      ));
      const first = (await view.findByLabelText(
        "First name",
        {},
        { timeout: 3000 },
      )) as HTMLElement;
      const code = view.getByLabelText("Invitation code");
      const colour = getComputedStyle(first).borderTopColor;
      expect(colour).not.toBe("");
      expect(colour).toBe(getComputedStyle(code).borderTopColor);
    });
  },
);
