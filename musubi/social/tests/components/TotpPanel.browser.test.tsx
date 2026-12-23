import { AuthContext } from "@osn/client/solid";
import { Temporal } from "@shared/temporal";
import { resetToasts, Toaster } from "@shared/toast";
import { cleanup, screen, waitFor, within } from "@tools/solid-testing";
import { renderAt } from "@tools/solid-testing/router";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";

import "../../src/App.css";
import { expectCopyGlyph } from "../test-support/copy-glyph";

const SECRET = "JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP";
const GROUPED = "JBSW Y3DP EHPK 3PXP JBSW Y3DP EHPK 3PXP";
const KEY_LABEL = "Or enter this setup key by hand";
const INTRO = /^A six-digit code from an app on your phone/;

const ADDED = Math.floor(
  Temporal.PlainDateTime.from("2026-10-21T12:00").toZonedDateTime(Temporal.Now.timeZoneId())
    .epochMilliseconds / 1000,
);
const THREE_DAYS_AGO = Math.floor(
  Temporal.Now.zonedDateTimeISO().subtract({ days: 3 }).withPlainTime("12:00").epochMilliseconds /
    1000,
);

const NONE = { enrolled: false, label: null, createdAt: null, lastUsedAt: null };
const SET_UP = { enrolled: true, label: "iPhone", createdAt: ADDED, lastUsedAt: THREE_DAYS_AGO };

const fixture = vi.hoisted(() => ({
  status: null as unknown,
  statusFails: false,
  statusReads: 0,
  confirmRefused: false,
}));

const refusal = (status: number, code: string) =>
  Object.assign(new Error("PLANTED"), { status, code });

vi.mock("@osn/auth-ui/ProfileOnboarding", () => ({ ProfileOnboarding: () => null }));
vi.mock("../../src/lib/authClients", () => ({
  accountClient: {},
  registrationClient: { checkHandle: () => Promise.resolve({ available: true }) },
  passkeysClient: {
    list: () =>
      Promise.resolve({
        passkeys: [
          {
            id: "pk_aaaaaaaaaaaa",
            label: "Safari on iOS",
            aaguid: null,
            transports: null,
            backupEligible: false,
            backupState: false,
            createdAt: 1_790_000_000,
            lastUsedAt: null,
          },
        ],
      }),
    delete: () => new Promise(() => {}),
    rename: () => new Promise(() => {}),
    registerBegin: () => new Promise(() => {}),
    registerComplete: () => new Promise(() => {}),
  },
  stepUpClient: {
    passkeyBegin: () => Promise.resolve({ options: { challenge: "abc" } }),
    passkeyComplete: () => Promise.resolve({ token: "stpup_x", expiresIn: 300 }),
    emailBegin: () => new Promise(() => {}),
    emailStatus: () => new Promise(() => {}),
  },
  totpClient: {
    status: async () => {
      fixture.statusReads += 1;
      if (fixture.statusFails) throw refusal(503, "temporarily_unavailable");
      return { ...(fixture.status as object) };
    },
    enrollBegin: async () => ({
      otpauthUri: `otpauth://totp/Musubi:alice?secret=${SECRET}&issuer=Musubi`,
      totpSecret: SECRET,
    }),
    enrollComplete: async () => {
      if (fixture.confirmRefused) throw refusal(400, "invalid_code");
      return { enrolled: true };
    },
    disable: () => new Promise(() => {}),
  },
  sessionsClient: {
    list: () =>
      Promise.resolve({
        sessions: [
          {
            id: "aaaa000000000001",
            uaLabel: "Firefox on macOS",
            signedInAt: 1_700_000_000,
            lastUsedAt: 1_700_000_100,
            expiresAt: 1_702_592_000,
            isCurrent: true,
          },
        ],
      }),
  },
  recoveryClient: {
    getRecoveryCodesStatus: () => Promise.resolve({ active: 10, total: 10, generatedAt: null }),
    generateRecoveryCodes: () => new Promise(() => {}),
  },
}));
vi.mock("../../src/lib/webauthn-ceremony", () => ({
  runPasskeyCeremony: () => Promise.resolve({ id: "cred", rawId: "cred" }),
}));
vi.mock("../../src/lib/webauthn-registration", () => ({ runPasskeyRegistration: () => {} }));

import { SettingsPage } from "../../src/pages/SettingsPage";

const SHOTS = "../../../../e2e-artifacts/musubi-totp";

const ACCESS_TOKEN = `header.${btoa(JSON.stringify({ sub: "prof_1" }))}.signature`;

function authValue() {
  const session = { accessToken: ACCESS_TOKEN, idToken: null, expiresAt: 0, scopes: [] };
  const resource = <T,>(value: T) =>
    Object.assign(() => value, {
      state: "ready",
      loading: false,
      error: undefined,
      latest: value,
      refetch: () => {},
      mutate: () => {},
    });
  return {
    sessionError: () => undefined,
    session: resource(session),
    profiles: resource([]),
    maxProfiles: () => 5,
    mainProfileId: () => null,
    activeProfileId: () => null,
  };
}

async function security(status: unknown, width: number, theme: string) {
  document.documentElement.classList.toggle("dark", theme === "dark");
  await page.viewport(width, 1000);
  fixture.status = status;
  renderAt("/settings#security", [{ path: "/settings", component: SettingsPage }], {
    wrapper: (props) => (
      <>
        {/* eslint-disable-next-line @typescript-eslint/no-explicit-any -- mocked AuthContext */}
        <AuthContext value={authValue() as any}>{props.children}</AuthContext>
        <Toaster position={width < 768 ? "top-center" : "bottom-right"} />
      </>
    ),
  });
  return waitFor(() => screen.getByRole("heading", { name: "Authenticator app" }));
}

async function settle() {
  await vi.waitFor(() => expect(document.querySelector("[data-starting-style]")).toBeNull());
  const ending = document
    .getAnimations()
    .filter((a) => Number.isFinite(a.effect?.getComputedTiming().endTime ?? 0));
  await Promise.all(ending.map((a) => a.finished.catch(() => {})));
}

function expectNoSidewaysScroll() {
  expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(window.innerWidth);
}

async function openSetup() {
  await userEvent.click(
    await waitFor(() => screen.getByRole("button", { name: "Add an authenticator app" })),
  );
  const sheet = await waitFor(() => screen.getByRole("dialog"));
  await userEvent.click(within(sheet).getByRole("button", { name: /Use passkey/ }));
  const key = await waitFor(() => screen.getByText(GROUPED));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  return key;
}

beforeAll(async () => {
  document.documentElement.classList.remove("dark");
  await import("../../src/components/SecuritySection");
});

afterEach(() => {
  cleanup();
  resetToasts();
  vi.restoreAllMocks();
  document.getSelection()?.removeAllRanges();
  document.documentElement.classList.remove("dark");
  fixture.statusFails = false;
  fixture.confirmRefused = false;
});

function actionPlace() {
  const heading = screen
    .getByRole("heading", { name: "Authenticator app" })
    .getBoundingClientRect();
  const intro = screen.getByText(INTRO).getBoundingClientRect();
  const add = screen
    .getByRole("button", { name: "Add an authenticator app" })
    .getBoundingClientRect();
  const middle = (box: DOMRect) => (box.top + box.bottom) / 2;
  return {
    gapUnderIntro: Math.round(add.top - intro.bottom),
    besideHeading: add.bottom <= intro.top && Math.abs(middle(add) - middle(heading)) < 1,
    atStart: Math.abs(add.left - intro.left) < 1,
    atEnd: Math.abs(add.right - intro.right) < 1,
    ownWidth: add.width < intro.width,
  };
}

const placed = (width: number) =>
  width < 768
    ? { gapUnderIntro: 12, besideHeading: false, atStart: true, atEnd: false, ownWidth: true }
    : {
        gapUnderIntro: expect.any(Number),
        besideHeading: true,
        atStart: false,
        atEnd: true,
        ownWidth: true,
      };

describe("Settings → Authenticator app at 390px, the issue's phone", () => {
  it("none set up: the action sits under the intro, at its own width", async () => {
    await security(NONE, 390, "light");
    await waitFor(() => screen.getByRole("button", { name: "Add an authenticator app" }));
    expect(actionPlace()).toEqual(placed(390));
    expectNoSidewaysScroll();
  });
});

describe("Settings → Authenticator app: a copy of a selection inside the key", () => {
  it("is the key without its spaces, whole or in part, and as the browser copies it beyond the key", async () => {
    await security(NONE, 320, "light");
    const key = await openSetup();
    const text = key.firstChild as Text;
    const scratch = document.createElement("input");
    scratch.setAttribute("aria-label", "Scratch");
    document.body.append(scratch);
    try {
      for (const [from, to, pasted] of [
        [0, GROUPED.length, SECRET],
        [0, 9, "JBSWY3DP"],
      ] as const) {
        await userEvent.click(key);
        const range = document.createRange();
        range.setStart(text, from);
        range.setEnd(text, to);
        const selection = document.getSelection()!;
        selection.removeAllRanges();
        selection.addRange(range);
        await userEvent.copy();
        scratch.value = "";
        await userEvent.click(scratch);
        await userEvent.paste();
        expect(scratch.value).toBe(pasted);
      }
      await userEvent.click(key);
      const caption = screen.getByText(KEY_LABEL).firstChild as Text;
      const range = document.createRange();
      range.setStart(caption, 0);
      range.setEnd(text, 9);
      const selection = document.getSelection()!;
      selection.removeAllRanges();
      selection.addRange(range);
      await userEvent.copy();
      scratch.value = "";
      await userEvent.click(scratch);
      await userEvent.paste();
      expect(scratch.value).toContain(KEY_LABEL);
      expect(scratch.value).toContain("JBSW Y3DP");
    } finally {
      scratch.remove();
    }
  });
});

const SCREENS = [320, 768].flatMap((width) =>
  ["light", "dark"].map((theme) => [width, theme] as const),
);

describe.each(SCREENS)("Settings → Authenticator app at %ipx, %s", (width, theme) => {
  const shot = (name: string, of: "panel" | "page" | "key" = "panel") =>
    page.screenshot({
      path: `${SHOTS}/${name}-${width}-${theme}.png`,
      ...(of === "page"
        ? {}
        : {
            element:
              of === "key"
                ? screen.getByRole("figure", { name: KEY_LABEL })
                : (screen
                    .getByRole("heading", { name: "Authenticator app" })
                    .closest("section") as HTMLElement),
          }),
    });

  it("none set up: the action under the intro on a phone, beside the heading from md", async () => {
    await security(NONE, width, theme);
    await waitFor(() => screen.getByRole("button", { name: "Add an authenticator app" }));
    expect(actionPlace()).toEqual(placed(width));
    expectNoSidewaysScroll();
    await settle();
    await shot("none");
  });

  it("the add's step-up sheet, saying why", async () => {
    await security(NONE, width, theme);
    await userEvent.click(
      await waitFor(() => screen.getByRole("button", { name: "Add an authenticator app" })),
    );
    const sheet = await waitFor(() => screen.getByRole("dialog"));
    expect(sheet.textContent).toContain("To add an authenticator app, confirm it's you.");
    await settle();
    await shot("add-sheet", "page");
  });

  it("setting up: the key in fours, each group on one line, inside the column", async () => {
    await security(NONE, width, theme);
    const key = await openSetup();
    const text = key.firstChild as Text;
    expect(text.data).toBe(GROUPED);
    const well = key.getBoundingClientRect();
    const lines = new Map<number, number>();
    for (let start = 0; start < GROUPED.length; start += 5) {
      const range = document.createRange();
      range.setStart(text, start);
      range.setEnd(text, start + 4);
      const rects = range.getClientRects();
      expect(rects).toHaveLength(1);
      expect(rects[0]!.left).toBeGreaterThanOrEqual(well.left + 12 - 0.5);
      expect(rects[0]!.right).toBeLessThanOrEqual(well.right - 12 + 0.5);
      const top = Math.round(rects[0]!.top);
      lines.set(top, (lines.get(top) ?? 0) + 1);
    }
    const heights = ["Confirm", "Cancel"].map((name) =>
      Math.round(screen.getByRole("button", { name }).getBoundingClientRect().height),
    );
    expect(heights).toEqual(width < 768 ? [40, 40] : [36, 36]);
    expect([...lines.values()]).toEqual(width < 768 ? [4, 4] : [8]);
    expectNoSidewaysScroll();
    await settle();
    await shot("setup");
    await shot("setup-key", "key");
  });

  it("the key copied: Copied beside Copy, and nothing under it moved", async () => {
    await security(NONE, width, theme);
    await openSetup();
    const write = vi.spyOn(navigator.clipboard, "writeText").mockResolvedValue();
    const copy = screen.getByRole("button", { name: "Copy setup key" });
    const glyph = expectCopyGlyph(copy, "Copy");
    const subtle = document.createElement("span");
    subtle.style.color = "var(--subtle)";
    document.body.append(subtle);
    expect(getComputedStyle(glyph).color).toBe(getComputedStyle(subtle).color);
    subtle.remove();
    const name = screen.getByRole("textbox", { name: "Name this device (optional)" });
    const below = () => name.getBoundingClientRect().top - copy.getBoundingClientRect().top;
    const before = below();
    await userEvent.click(copy);
    const region = within(screen.getByRole("figure", { name: KEY_LABEL })).getByRole("status");
    await waitFor(() => expect(region.textContent).toBe("Copied"));
    expect(write).toHaveBeenCalledWith(SECRET);
    const button = copy.getBoundingClientRect();
    const said = region.getBoundingClientRect();
    const key = screen.getByText(GROUPED).getBoundingClientRect();
    expect({
      underKey: Math.round(button.top - key.bottom),
      height: Math.round(button.height),
      afterCopy: Math.round(said.left - button.right),
    }).toEqual({ underKey: 12, height: width < 768 ? 40 : 36, afterCopy: 12 });
    expect(said.top).toBeGreaterThanOrEqual(button.top);
    expect(said.bottom).toBeLessThanOrEqual(button.bottom);
    expect(below()).toBe(before);
    await shot("copied", "key");
  });

  it("a copy the browser refused: the line above Copy, and no Copied", async () => {
    await security(NONE, width, theme);
    await openSetup();
    vi.spyOn(navigator.clipboard, "writeText").mockRejectedValue(
      new DOMException("Write permission denied.", "NotAllowedError"),
    );
    await userEvent.click(screen.getByRole("button", { name: "Copy setup key" }));
    const figure = screen.getByRole("figure", { name: KEY_LABEL });
    const line = await waitFor(() => within(figure).getByRole("alert"));
    expect(line.textContent).toContain("Couldn't copy the setup key. Copy it by hand.");
    expect(within(figure).getByRole("status").textContent).toBe("");
    const box = line.getBoundingClientRect();
    const key = screen.getByText(GROUPED).getBoundingClientRect();
    const copy = screen.getByRole("button", { name: "Copy setup key" }).getBoundingClientRect();
    expect([Math.round(box.top - key.bottom), Math.round(copy.top - box.bottom)]).toEqual([12, 12]);
    expectNoSidewaysScroll();
    await settle();
    await shot("copy-refused", "key");
  });

  it("a refused code: the line under the boxes, the key kept", async () => {
    fixture.confirmRefused = true;
    await security(NONE, width, theme);
    await openSetup();
    await userEvent.keyboard("123456");
    await userEvent.click(screen.getByRole("button", { name: "Confirm" }));
    const boxes = screen.getByRole("group", { name: "Code from the app" });
    const line = await waitFor(() => screen.getByText(/That code didn't work/));
    expect(line.getBoundingClientRect().top).toBeGreaterThanOrEqual(
      boxes.getBoundingClientRect().bottom,
    );
    expect(screen.getByText(GROUPED)).toBeTruthy();
    expectNoSidewaysScroll();
    await settle();
    await shot("code-refused");
  });

  it("set up: the day it was added and how many days since it was used", async () => {
    await security(SET_UP, width, theme);
    const name = await waitFor(() => screen.getByText("iPhone"));
    const words = name.parentElement!.textContent ?? "";
    const day = new Intl.DateTimeFormat(undefined, {
      year: "numeric",
      month: "short",
      day: "numeric",
    }).format(ADDED * 1000);
    expect(words).toContain(`Added ${day}`);
    expect(words).toContain("Last used 3 days ago");
    expect(words).not.toMatch(/\d{1,2}:\d{2}/);
    expect(document.body.textContent).not.toContain("Added never");
    expectNoSidewaysScroll();
    await settle();
    await shot("set-up");
  });

  it("a status that failed to load: the line, and a Try again that reads again", async () => {
    fixture.statusFails = true;
    await security(NONE, width, theme);
    const line = await waitFor(() => screen.getByText(/Your authenticator app didn't load/));
    expect(line.closest('[role="alert"]')).not.toBeNull();
    expectNoSidewaysScroll();
    await settle();
    await shot("load-failed");
    const reads = fixture.statusReads;
    fixture.statusFails = false;
    await userEvent.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() => screen.getByRole("button", { name: "Add an authenticator app" }));
    expect(fixture.statusReads).toBe(reads + 1);
  });
});
