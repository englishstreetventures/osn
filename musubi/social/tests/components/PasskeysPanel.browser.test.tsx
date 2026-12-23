import { AuthContext } from "@osn/client/solid";
import { Temporal } from "@shared/temporal";
import { resetToasts, Toaster } from "@shared/toast";
import { cleanup, screen, waitFor, within } from "@tools/solid-testing";
import { renderAt } from "@tools/solid-testing/router";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";

import "../../src/App.css";

const ADDED = Math.floor(
  Temporal.PlainDateTime.from("2026-10-21T12:00").toZonedDateTime(Temporal.Now.timeZoneId())
    .epochMilliseconds / 1000,
);
const THREE_DAYS_AGO = Math.floor(
  Temporal.Now.zonedDateTimeISO().subtract({ days: 3 }).withPlainTime("12:00").epochMilliseconds /
    1000,
);

const passkey = (id: string, label: string | null, lastUsedAt: number | null, synced = false) => ({
  id,
  label,
  aaguid: null,
  transports: null,
  backupEligible: synced,
  backupState: synced,
  createdAt: ADDED,
  lastUsedAt,
});

const TWO = [
  passkey("pk_aaaaaaaaaaaa", "Safari on iOS", THREE_DAYS_AGO),
  passkey("pk_bbbbbbbbbbbb", "Chrome on Windows", null, true),
];

const fixture = vi.hoisted(() => ({
  rows: [] as unknown[],
  stepUp: false,
}));

vi.mock("@osn/auth-ui/ProfileOnboarding", () => ({ ProfileOnboarding: () => null }));
vi.mock("../../src/lib/authClients", () => ({
  accountClient: {},
  registrationClient: { checkHandle: () => Promise.resolve({ available: true }) },
  passkeysClient: {
    list: async () => ({ passkeys: fixture.rows }),
    rename: ({ id, label }: { id: string; label: string }) => {
      fixture.rows = fixture.rows.map((row) =>
        (row as { id: string }).id === id ? { ...(row as object), label } : row,
      );
      return Promise.resolve({ success: true });
    },
    delete: () => new Promise(() => {}),
    registerBegin: () => new Promise(() => {}),
    registerComplete: () => new Promise(() => {}),
  },
  stepUpClient: {
    passkeyBegin: () =>
      fixture.stepUp ? Promise.resolve({ options: { challenge: "abc" } }) : new Promise(() => {}),
    passkeyComplete: () => Promise.resolve({ token: "stpup_x", expiresIn: 300 }),
    emailBegin: () => new Promise(() => {}),
    emailStatus: () => new Promise(() => {}),
  },
  totpClient: { status: () => Promise.resolve({ enrolled: false }) },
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

const SHOTS = "../../../../e2e-artifacts/musubi-passkeys";

const LAST_PASSKEY = "You can't remove your last passkey.";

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

async function security(rows: unknown[], width: number, theme: string) {
  document.documentElement.classList.toggle("dark", theme === "dark");
  await page.viewport(width, 1000);
  fixture.rows = rows;
  renderAt("/settings#security", [{ path: "/settings", component: SettingsPage }], {
    wrapper: (props) => (
      <>
        {/* eslint-disable-next-line @typescript-eslint/no-explicit-any -- mocked AuthContext */}
        <AuthContext value={authValue() as any}>{props.children}</AuthContext>
        <Toaster position={width < 768 ? "top-center" : "bottom-right"} />
      </>
    ),
  });
  return waitFor(() => screen.getByRole("heading", { name: "Passkeys" }));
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

const cardOf = (el: Element) => el.closest("li")!.firstElementChild as HTMLElement;

beforeAll(async () => {
  document.documentElement.classList.remove("dark");
  await import("../../src/components/SecuritySection");
});

afterEach(() => {
  cleanup();
  resetToasts();
  document.documentElement.classList.remove("dark");
  fixture.stepUp = false;
});

const SCREENS = [320, 768].flatMap((width) =>
  ["light", "dark"].map((theme) => [width, theme] as const),
);

describe.each(SCREENS)("Settings → Passkeys at %ipx, %s", (width, theme) => {
  const shot = (name: string) =>
    page.screenshot({ path: `${SHOTS}/${name}-${width}-${theme}.png` });

  it("two passkeys: the rows, their days, and the rule under the list", async () => {
    await security(TWO, width, theme);
    const remove = await waitFor(() =>
      screen.getByRole("button", { name: "Remove Safari on iOS" }),
    );
    expect((remove as HTMLButtonElement).disabled).toBe(false);
    const row = cardOf(remove);
    expect(row.textContent).toContain("Last used 3 days ago");
    expect(row.textContent).not.toMatch(/\d{1,2}:\d{2}/);
    const rule = screen.getByText(LAST_PASSKEY);
    const list = row.closest("ul")!;
    expect(rule.getBoundingClientRect().top).toBeGreaterThanOrEqual(
      list.getBoundingClientRect().bottom,
    );
    expect(rule.closest("[aria-busy]")).toBeNull();
    expectNoSidewaysScroll();
    await settle();
    await shot("two");
  });

  it("the last passkey: Remove disabled, described by the line 12px under its row", async () => {
    await security([TWO[0]], width, theme);
    const remove = (await waitFor(() =>
      screen.getByRole("button", { name: "Remove Safari on iOS" }),
    )) as HTMLButtonElement;
    expect(remove.disabled).toBe(true);
    const rule = screen.getByText(LAST_PASSKEY);
    expect(remove.getAttribute("aria-describedby")?.split(" ")).toContain(rule.id);
    const gap = rule.getBoundingClientRect().top - cardOf(remove).getBoundingClientRect().bottom;
    expect(gap).toBeCloseTo(12, 0);
    expectNoSidewaysScroll();
    await settle();
    await shot("last");
  });

  it("a rename open: the field focused on the name, Save and Cancel inside the card", async () => {
    await security(TWO, width, theme);
    await userEvent.click(
      await waitFor(() => screen.getByRole("button", { name: "Rename Chrome on Windows" })),
    );
    const field = screen.getByRole("textbox", { name: "Passkey name" }) as HTMLInputElement;
    expect(document.activeElement).toBe(field);
    expect(field.value).toBe("Chrome on Windows");
    expect([field.selectionStart, field.selectionEnd]).toEqual([0, field.value.length]);
    const card = cardOf(field).getBoundingClientRect();
    for (const name of ["Save", "Cancel"]) {
      const button = screen.getByRole("button", { name }).getBoundingClientRect();
      expect(button.right).toBeLessThanOrEqual(card.right);
      expect(button.left).toBeGreaterThanOrEqual(card.left);
    }
    const box = field.getBoundingClientRect();
    const lastMeta = within(cardOf(field)).getByText("Never used").getBoundingClientRect();
    const save = screen.getByRole("button", { name: "Save" }).getBoundingClientRect();
    expect(box.width).toBeGreaterThan(width < 768 ? card.width - 40 : card.width / 2);
    expect(width < 768 ? save.top - lastMeta.bottom : save.left - box.right).toBeCloseTo(12, 0);
    expectNoSidewaysScroll();
    await settle();
    await shot("rename");
  });

  it("a removal's step-up sheet, titled with the passkey", async () => {
    await security(TWO, width, theme);
    await userEvent.click(
      await waitFor(() => screen.getByRole("button", { name: "Remove Safari on iOS" })),
    );
    const sheet = await waitFor(() =>
      screen.getByRole("dialog", { name: "Remove Safari on iOS?" }),
    );
    await settle();
    const title = within(sheet).getByRole("heading", { name: "Remove Safari on iOS?" });
    const panel = sheet.getBoundingClientRect();
    expect(title.getBoundingClientRect().right).toBeLessThanOrEqual(panel.right);
    expect(title.getBoundingClientRect().left).toBeGreaterThanOrEqual(panel.left);
    await shot("remove-sheet");
  });

  it("no passkeys: the warning in the list's place, and no rule", async () => {
    await security([], width, theme);
    await waitFor(() => screen.getByText("You don't have any passkeys yet."));
    expect(screen.queryByText(LAST_PASSKEY)).toBeNull();
    expect(screen.getByRole("button", { name: "Add a passkey" })).toBeTruthy();
    expectNoSidewaysScroll();
    await settle();
    await shot("empty");
  });

  it("a rename saved: the new name, and the toast that says so", async () => {
    fixture.stepUp = true;
    await security(TWO, width, theme);
    await userEvent.click(
      await waitFor(() => screen.getByRole("button", { name: "Rename Safari on iOS" })),
    );
    await userEvent.keyboard("Phone{Enter}");
    const sheet = await waitFor(() => screen.getByRole("dialog"));
    await userEvent.click(within(sheet).getByRole("button", { name: /Use passkey/ }));
    const toastLine = await waitFor(() => screen.getByText("Passkey renamed"));
    await waitFor(() =>
      expect(document.activeElement).toBe(screen.getByRole("button", { name: "Rename Phone" })),
    );
    await settle();
    const toastBox = toastLine.getBoundingClientRect();
    expect(toastBox.left).toBeGreaterThanOrEqual(0);
    expect(toastBox.right).toBeLessThanOrEqual(window.innerWidth);
    expect(toastBox.top).toBeGreaterThanOrEqual(0);
    await shot("renamed");
  });
});
