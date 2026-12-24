import { AuthContext } from "@osn/client/solid";
import { Button } from "@shared/ui/ui/button";
import { cleanup, render, screen, waitFor, within } from "@tools/solid-testing";
import { afterEach, describe, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";

import "../../src/App.css";

vi.mock("../../src/lib/authClients", () => {
  const wait = () => new Promise<never>(() => {});
  return {
    loginClient: { passkeyBegin: wait, passkeyComplete: wait },
    recoveryClient: {},
    registrationClient: { checkHandle: wait },
  };
});

const never = () => new Promise<never>(() => {});

import { AuthDialogs } from "../../src/components/AuthDialogs";

const SHOTS = "../../../../e2e-artifacts/musubi-dialogs";

function signedOut() {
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
    session: resource(null),
    profiles: resource(null),
    activeProfileId: () => null,
    adoptSession: never,
  };
}

async function openDialog(which: "signIn" | "register", width: number, theme: string) {
  document.documentElement.classList.toggle("dark", theme === "dark");
  await page.viewport(width, width < 768 ? 844 : 900);
  render(() => (
    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- mocked AuthContext
    <AuthContext value={signedOut() as any}>
      <Button variant="secondary" size="sm">
        Probe secondary
      </Button>
      <AuthDialogs
        showSignIn={which === "signIn"}
        onShowSignInChange={() => {}}
        showRegister={which === "register"}
        onShowRegisterChange={() => {}}
      />
    </AuthContext>
  ));
  const name = which === "signIn" ? "Sign in to Musubi" : "Create your Musubi account";
  const sheet = await waitFor(() => screen.getByRole("dialog", { name }));
  await waitFor(() => expect(sheet.querySelector("[aria-busy]")).toBeNull());
  await settle();
  return sheet;
}

async function settle() {
  await vi.waitFor(() => expect(document.querySelector("[data-starting-style]")).toBeNull());
  const ending = document
    .getAnimations()
    .filter((a) => Number.isFinite(a.effect?.getComputedTiming().endTime ?? 0));
  await Promise.all(ending.map((a) => a.finished.catch(() => {})));
}

function look(element: Element) {
  const style = getComputedStyle(element);
  return {
    backgroundColor: style.backgroundColor,
    color: style.color,
    borderTopWidth: style.borderTopWidth,
  };
}

function footerRow(sheet: HTMLElement): string[] {
  const cancel = within(sheet).getByRole("button", { name: "Cancel" });
  return [...cancel.parentElement!.querySelectorAll("button")].map((b) => b.textContent ?? "");
}

function expectLayout(sheet: HTMLElement, width: number) {
  const title = within(sheet).getByRole("heading", { level: 2 });
  const header = title.parentElement!;
  expect(header.querySelectorAll("button")).toHaveLength(0);
  expect(getComputedStyle(title).textAlign).toBe("center");
  const box = sheet.getBoundingClientRect();
  const span = textBox(title);
  expect(Math.abs(span.left + span.width / 2 - (box.left + box.width / 2))).toBeLessThanOrEqual(1);

  const cancel = within(sheet).getByRole("button", { name: "Cancel" });
  const row = [...cancel.parentElement!.querySelectorAll("button")];
  expect(look(cancel)).toEqual(
    look(screen.getByRole("button", { name: "Probe secondary", hidden: true })),
  );
  const tall = width < 768 ? 40 : 32;
  for (const button of row) {
    const rect = button.getBoundingClientRect();
    expect(rect.height).toBeCloseTo(tall, 0);
    expect(rect.top).toBeCloseTo(row[0]!.getBoundingClientRect().top, 0);
    expect(rect.right).toBeLessThanOrEqual(box.right - 16 + 0.5);
    expect(button.scrollWidth).toBeLessThanOrEqual(button.clientWidth);
  }
  expect(sheet.scrollWidth).toBeLessThanOrEqual(sheet.clientWidth);
}

function textBox(element: Element): DOMRect {
  const range = document.createRange();
  range.selectNodeContents(element);
  return range.getBoundingClientRect();
}

afterEach(() => {
  cleanup();
  document.documentElement.classList.remove("dark");
});

const THEMES = ["light", "dark"] as const;
const WIDTHS = [320, 390, 1440] as const;

describe("the sign-in dialog", () => {
  for (const theme of THEMES) {
    it.each(WIDTHS)(
      `centres its title and pairs Cancel with Continue at %ipx (${theme})`,
      async (width) => {
        const sheet = await openDialog("signIn", width, theme);
        expect(footerRow(sheet)).toEqual(["Cancel", "Continue"]);
        expectLayout(sheet, width);
        const link = within(sheet).getByRole("button", { name: "Lost your passkey?" });
        const field = within(sheet).getByLabelText("Email or @handle");
        const linkBox = link.getBoundingClientRect();
        const fieldBox = field.getBoundingClientRect();
        expect(linkBox.top).toBeGreaterThan(fieldBox.bottom);
        expect(
          Math.abs(linkBox.left + linkBox.width / 2 - (fieldBox.left + fieldBox.width / 2)),
        ).toBeLessThanOrEqual(1);
        await page.screenshot({ path: `${SHOTS}/sign-in-${width}-${theme}.png` });
      },
    );
  }

  it("opens with focus on the dialog, not on a field or a button", async () => {
    const sheet = await openDialog("signIn", 390, "light");
    await waitFor(() => expect(document.activeElement).toBe(sheet));
    await userEvent.keyboard("{Tab}");
    expect(document.activeElement).toBe(within(sheet).getByLabelText("Email or @handle"));
  });

  it("pairs Cancel with the recovery chooser's own action at 320px", async () => {
    const sheet = await openDialog("signIn", 320, "light");
    await userEvent.click(within(sheet).getByRole("button", { name: "Lost your passkey?" }));
    const renamed = await waitFor(() =>
      screen.getByRole("dialog", { name: "Recover your account" }),
    );
    expect(footerRow(renamed)).toEqual(["Cancel", "Email me a link"]);
    expectLayout(renamed, 320);
    await page.screenshot({ path: `${SHOTS}/recovery-chooser-320-light.png` });
  });
});

describe("the create-account dialog", () => {
  for (const theme of THEMES) {
    it.each(WIDTHS)(
      `centres its title and pairs Cancel with the send at %ipx (${theme})`,
      async (width) => {
        const sheet = await openDialog("register", width, theme);
        expect(footerRow(sheet)).toEqual(["Cancel", "Send verification link"]);
        expectLayout(sheet, width);
        const column = within(sheet).getByLabelText("Email").getBoundingClientRect().width;
        expect(column).toBeCloseTo(sheet.clientWidth - 32, 0);
        await page.screenshot({ path: `${SHOTS}/create-account-${width}-${theme}.png` });
      },
    );
  }

  it("opens with focus on the dialog, not on the i beside Email", async () => {
    const sheet = await openDialog("register", 390, "light");
    await waitFor(() => expect(document.activeElement).toBe(sheet));
  });
});

function focusReach(element: Element): number {
  const style = getComputedStyle(element);
  const outline =
    style.outlineStyle === "none"
      ? 0
      : Number.parseFloat(style.outlineWidth) + Number.parseFloat(style.outlineOffset);
  const spreads = [
    ...style.boxShadow.matchAll(/(-?[\d.]+)px\s+(-?[\d.]+)px\s+(-?[\d.]+)px\s+(-?[\d.]+)px/g),
  ].map((m) => Number.parseFloat(m[4]!));
  return Math.max(outline, 0, ...spreads);
}

describe("the create-account dialog on a short phone", () => {
  for (const theme of THEMES) {
    it(`scrolls under its title, with a fade in the sheet's colour (${theme})`, async () => {
      const sheet = await openDialog("register", 390, theme);
      await page.viewport(390, 480);
      await settle();
      const title = within(sheet).getByRole("heading", { level: 2 });
      const header = title.parentElement!;
      const band = () => getComputedStyle(header, "::after");
      expect(sheet.scrollHeight - sheet.clientHeight).toBeGreaterThan(16);
      expect(getComputedStyle(header).borderBottomColor).toBe("rgba(0, 0, 0, 0)");
      expect(Number(band().opacity)).toBe(0);
      await page.screenshot({ path: `${SHOTS}/create-account-short-rest-${theme}.png` });

      sheet.scrollTop = sheet.scrollHeight;
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      const top = sheet.getBoundingClientRect().top + sheet.clientTop;
      expect(Math.abs(header.getBoundingClientRect().top - top)).toBeLessThanOrEqual(0.5);
      expect(Number(band().opacity)).toBe(1);
      const card = theme === "dark" ? "rgb(36, 36, 36)" : "rgb(255, 255, 255)";
      expect(getComputedStyle(sheet).backgroundColor).toBe(card);
      expect(band().backgroundColor).toBe(card);
      expect(band().maskImage).toBe("linear-gradient(rgb(0, 0, 0), rgba(0, 0, 0, 0))");
      await page.screenshot({ path: `${SHOTS}/create-account-short-end-${theme}.png` });
    });
  }

  it("brings a field focused backwards, and its label, out from under the title and the fade", async () => {
    const sheet = await openDialog("register", 390, "light");
    await page.viewport(390, 480);
    await settle();
    const header = within(sheet).getByRole("heading", { level: 2 }).parentElement!;
    const email = within(sheet).getByLabelText("Email");
    const tabbable = [...sheet.querySelectorAll<HTMLElement>("input, button, a[href]")].filter(
      (el) =>
        el.tabIndex >= 0 && !el.hasAttribute("disabled") && !el.hasAttribute("data-focus-trap"),
    );
    const next = tabbable[tabbable.indexOf(email) + 1]!;
    sheet.scrollTop +=
      email.getBoundingClientRect().top -
      header.getBoundingClientRect().bottom +
      email.getBoundingClientRect().height / 2;
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    expect(email.getBoundingClientRect().top).toBeLessThan(header.getBoundingClientRect().bottom);
    next.focus({ preventScroll: true });
    await userEvent.keyboard("{Shift>}{Tab}{/Shift}");
    expect(document.activeElement).toBe(email);
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    const reach = focusReach(email);
    expect(reach).toBeGreaterThan(0);
    const clear = header.getBoundingClientRect().bottom + 16 - 0.5;
    expect(email.getBoundingClientRect().top - reach).toBeGreaterThanOrEqual(clear);
    const label = within(sheet).getByText("Email", { exact: true });
    expect(label.getBoundingClientRect().top).toBeGreaterThanOrEqual(clear);
    await page.screenshot({ path: `${SHOTS}/create-account-short-focus-back.png` });
  });
});
