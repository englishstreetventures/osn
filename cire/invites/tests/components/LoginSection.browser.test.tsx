import { FRAMES } from "@cire/invite-frames";
import { cleanup, render, within } from "@tools/solid-testing";
import { createSignal } from "solid-js";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";

import type { ClaimResult } from "../../src/components/types";
import { wearFrame } from "../test-support/frame-sheet";
import { LOGIN_PANELS, LoginSection } from "../test-support/login-section";

const household: ClaimResult = {
  publicId: "FEATHERSTONEHAUGH-JOY-RK97",
  familyName: "Featherstonehaugh",
  members: [
    {
      guestId: "g-max",
      firstName: "Maximiliana",
      lastName: "Featherstonehaugh",
      nickname: null,
      eventIds: [],
    },
    {
      guestId: "g-bo",
      firstName: "Bo",
      lastName: "Featherstonehaugh",
      nickname: null,
      eventIds: [],
    },
  ],
  events: [],
  rsvps: [],
  accountLink: {
    enabled: true,
    signedIn: true,
    linkedGuestIds: ["g-max"],
    account: {
      displayName: "Maximiliana Featherstonehaugh-Worthington",
      handle: "maximiliana_featherstonehaugh",
      avatarUrl: null,
      matchesMember: true,
    },
  },
  member: { guestId: "g-max" },
};

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe.each(FRAMES.map(({ id }) => id))(
  "LoginSection (%s) — the account link at phone width",
  (frameId) => {
    beforeAll(() => wearFrame(frameId));

    it("keeps the account and its controls inside the panel", async () => {
      await page.viewport(375, 900);
      vi.stubGlobal(
        "fetch",
        vi.fn(() => Promise.resolve(new Response(null, { status: 204 }))),
      );

      const view = render(() => (
        <LoginSection
          apiUrl="https://api.test"
          result={household}
          onClaimed={() => {}}
          onSignOut={() => {}}
          onMemberChange={() => {}}
          layout={LOGIN_PANELS[frameId]}
        />
      ));

      const heading = await view.findByText("Link your musubi account", {}, { timeout: 3000 });
      const link = heading.closest("section") as HTMLElement;
      expect(link.textContent).toContain("@maximiliana_featherstonehaugh");
      expect(link.textContent).toContain("Linked");
      expect(link.textContent).toContain("Unlink");
      expect(link.textContent).toContain("Not you?");

      const frame = [...document.querySelectorAll<HTMLElement>("[style]")].find(
        (el) => el.style.getPropertyValue("background-color") === "var(--invite-section-bg)",
      )!;
      const frameBox = frame.getBoundingClientRect();
      const linkBox = link.getBoundingClientRect();
      expect(linkBox.width, "the account link has no box").toBeGreaterThan(0);
      expect(linkBox.left).toBeGreaterThanOrEqual(frameBox.left);
      expect(linkBox.right).toBeLessThanOrEqual(frameBox.right);

      for (const child of link.querySelectorAll<HTMLElement>("button, output, span, p")) {
        expect(
          child.getBoundingClientRect().right,
          `"${child.textContent}" runs past the account link`,
        ).toBeLessThanOrEqual(linkBox.right + 0.5);
      }

      expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(window.innerWidth);
    });

    it("asks who the account is for inside the panel, by keyboard, with the ring where focus lands", async () => {
      await page.viewport(320, 900);
      const answers = [
        Response.json(
          {
            error: "other_guest_matches",
            guest: {
              guestId: "g-bo",
              firstName: "Maximiliana",
              lastName: "Featherstonehaugh-Worthingtonsmythe",
              nickname: null,
            },
          },
          { status: 422 },
        ),
        Response.json({ linked: true, guestId: "g-max" }, { status: 201 }),
      ];
      vi.stubGlobal(
        "fetch",
        vi.fn(() => Promise.resolve(answers.shift() ?? new Response(null, { status: 204 }))),
      );
      const [result, setResult] = createSignal<ClaimResult>({
        ...household,
        accountLink: { ...(household.accountLink as object), linkedGuestIds: [] },
      });
      const view = render(() => (
        <LoginSection
          apiUrl="https://api.test"
          result={result()}
          onClaimed={() => {}}
          onMemberChange={(update) => setResult(update(result()))}
          layout={LOGIN_PANELS[frameId]}
        />
      ));

      const link = await view.findByRole("button", { name: "Link" }, { timeout: 3000 });
      link.focus();
      await userEvent.keyboard("{Enter}");
      const asks = await view.findByText(/^This account’s name matches/);
      await expect.poll(() => document.activeElement).toBe(asks);
      expect(asks.matches(":focus-visible")).toBe(true);
      expect(getComputedStyle(asks).outlineStyle).not.toBe("none");

      const box = asks.closest("section") as HTMLElement;
      const inside = box.getBoundingClientRect();
      for (const child of box.querySelectorAll<HTMLElement>("button, span:not(.sr-only), p, a")) {
        const edge = child.getBoundingClientRect();
        expect(edge.right, `"${child.textContent}" runs past the box`).toBeLessThanOrEqual(
          inside.right + 0.5,
        );
      }
      for (const button of box.querySelectorAll("button")) {
        expect(button.scrollWidth, `"${button.textContent}" is cut`).toBeLessThanOrEqual(
          button.clientWidth,
        );
      }

      await userEvent.tab();
      await userEvent.tab();
      await userEvent.tab();
      expect(document.activeElement?.textContent).toMatch(/^No, I’m Maximiliana/);
      await userEvent.keyboard("{Enter}");
      const heading = view.getByRole("heading", { name: "Link your musubi account" });
      await expect.poll(() => document.activeElement).toBe(heading);
      expect(heading.matches(":focus-visible")).toBe(true);
      expect(getComputedStyle(heading).outlineStyle).not.toBe("none");
      expect(view.getByText("✓ Linked")).toBeTruthy();
    });
  },
);

const middle = (el: Element) => {
  const r = el.getBoundingClientRect();
  return (r.left + r.right) / 2;
};

const ERROR_LINES = [
  {
    name: "the claim code's",
    result: null,
    status: 500,
    message: "Something went wrong. Please try again.",
    async trigger(view: ReturnType<typeof render>) {
      await userEvent.fill(view.getByLabelText("Invitation code"), "WRONG-CODE");
      await userEvent.click(view.getByRole("button", { name: "Open invitation" }));
    },
  },
  {
    name: "the member choice's",
    result: { ...household, member: null },
    status: 500,
    message: "Couldn't save that. Please try again.",
    async trigger(view: ReturnType<typeof render>) {
      await userEvent.click(await view.findByRole("button", { name: "Bo" }));
    },
  },
  {
    name: "“Not you?”'s",
    result: household,
    status: 503,
    message: "Couldn't sign you out. Please try again.",
    async trigger(view: ReturnType<typeof render>) {
      const answering = (await view.findByText(/^Answering as/)).closest("p")!;
      within(answering).getByRole("button", { name: "Not you?" }).click();
    },
  },
] as const;

describe.each(ERROR_LINES)("LoginSection — $name error line keeps the column's alignment", (c) => {
  async function errorLine(frameId: "classic" | "gala") {
    wearFrame(frameId);
    await page.viewport(1024, 900);
    vi.stubGlobal(
      "fetch",
      vi.fn(() => Promise.resolve(new Response(null, { status: c.status }))),
    );
    const view = render(() => (
      <LoginSection
        apiUrl="https://api.test"
        result={c.result}
        onClaimed={() => {}}
        onSignOut={() => {}}
        onMemberChange={() => {}}
        layout={LOGIN_PANELS[frameId]}
      />
    ));
    await c.trigger(view);
    const alert = await view.findByRole("alert");
    return {
      text: alert.textContent,
      line: alert.getBoundingClientRect(),
      row: alert.parentElement!.getBoundingClientRect(),
      icon: alert.querySelector("svg")!.getBoundingClientRect(),
      middle: middle(alert),
    };
  }

  it("centres the error line's icon and words together in Classic", async () => {
    const { text, line, row, middle: mid } = await errorLine("classic");
    expect(text).toBe(`Error: ${c.message}`);
    expect(line.width).toBeGreaterThan(0);
    expect(row.width).toBeGreaterThan(line.width + 40);
    expect(Math.abs(mid - (row.left + row.right) / 2)).toBeLessThan(2);
  });

  it("starts the error line at the column's edge in Gala", async () => {
    const { text, line, row, icon } = await errorLine("gala");
    expect(text).toBe(`Error: ${c.message}`);
    expect(line.width).toBeGreaterThan(0);
    expect(icon.left - row.left).toBeLessThan(2);
  });
});

describe("LoginSection — a claim error too long for one line", () => {
  it("runs from the form's start in Classic, its words beside the icon", async () => {
    wearFrame("classic");
    await page.viewport(1024, 900);
    vi.stubGlobal(
      "fetch",
      vi.fn(() => Promise.resolve(new Response(null, { status: 401 }))),
    );
    const view = render(() => (
      <LoginSection
        apiUrl="https://api.test"
        result={null}
        onClaimed={() => {}}
        onSignOut={() => {}}
        onMemberChange={() => {}}
        layout={LOGIN_PANELS.classic}
      />
    ));
    await userEvent.fill(view.getByLabelText("Invitation code"), "WRONG-CODE");
    await userEvent.click(view.getByRole("button", { name: "Open invitation" }));
    const alert = await view.findByRole("alert");
    const words = alert.lastElementChild!;
    const range = document.createRange();
    range.selectNodeContents(words);
    const lines = [...range.getClientRects()];
    const icon = alert.querySelector("svg")!.getBoundingClientRect();
    const row = alert.parentElement!.getBoundingClientRect();
    expect(new Set(lines.map((r) => Math.round(r.top))).size).toBeGreaterThan(1);
    expect(icon.left - row.left).toBeLessThan(2);
    expect(lines[0]!.left - icon.right).toBeLessThan(12);
    expect(Math.abs(lines.at(-1)!.left - lines[0]!.left)).toBeLessThan(2);
  });
});
