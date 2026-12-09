import { AuthContext } from "@osn/client/solid";
import { Button } from "@shared/ui/ui/button";
import { createMemoryHistory, MemoryRouter, Route } from "@solidjs/router";
import { cleanup, render, screen, waitFor, within } from "@solidjs/testing-library";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";

import "../../src/App.css";

vi.mock("../../src/lib/authClients", () => ({
  accountClient: {},
  registrationClient: { checkHandle: () => Promise.resolve({ available: true }) },
}));

import { CreateProfileSheet } from "../../src/components/CreateProfileSheet";
import { closeCreateProfile } from "../../src/lib/create-profile";
import { SettingsPage } from "../../src/pages/SettingsPage";

const SHOTS = "../../../../e2e-artifacts/musubi-settings";

const DISMISSED_KEY = "@osn/ui:profile_onboarding_dismissed";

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
    session: resource(session),
    profiles: resource([{ id: "prof_1", handle: "ada", displayName: "Ada" }]),
    maxProfiles: () => 5,
    activeProfileId: () => "prof_1",
    createProfile: () => new Promise(() => {}),
  };
}

async function openCreate(width: number, theme: string) {
  document.documentElement.classList.toggle("dark", theme === "dark");
  await page.viewport(width, 900);
  const history = createMemoryHistory();
  history.set({ value: "/settings" });
  render(() => (
    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- mocked AuthContext
    <AuthContext.Provider value={authValue() as any}>
      <MemoryRouter history={history}>
        <Route path="/settings" component={SettingsPage} />
      </MemoryRouter>
      <CreateProfileSheet />
    </AuthContext.Provider>
  ));
  await userEvent.click(
    await waitFor(() => screen.getByRole("button", { name: "Create profile" })),
  );
  return waitFor(() => screen.getByRole("dialog", { name: "Create a new profile" }));
}

function rgb(color: string): number[] {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 1;
  const context = canvas.getContext("2d")!;
  context.fillStyle = color;
  context.fillRect(0, 0, 1, 1);
  return [...context.getImageData(0, 0, 1, 1).data];
}

function expectSecondaryCancel(sheet: HTMLElement) {
  render(() => (
    <Button variant="secondary" data-testid="secondary-probe">
      Cancel
    </Button>
  ));
  const probe = getComputedStyle(screen.getByTestId("secondary-probe"));
  const cancel = getComputedStyle(within(sheet).getByRole("button", { name: "Cancel" }));
  expect([rgb(cancel.backgroundColor), rgb(cancel.color)]).toEqual([
    rgb(probe.backgroundColor),
    rgb(probe.color),
  ]);
}

async function settle() {
  const ending = document
    .getAnimations()
    .filter((a) => Number.isFinite(a.effect?.getComputedTiming().endTime ?? 0));
  await Promise.all(ending.map((a) => a.finished.catch(() => {})));
}

beforeEach(() => {
  localStorage.removeItem(DISMISSED_KEY);
});

const noDialog = () => waitFor(() => expect(document.querySelector('[role="dialog"]')).toBeNull());

afterEach(async () => {
  closeCreateProfile();
  await noDialog();
  cleanup();
  document.documentElement.classList.remove("dark");
});

describe("the create-profile dialog over Settings", () => {
  it.each(["light", "dark"])(
    "is a bottom sheet at 390px, dismissed by a secondary Cancel (%s)",
    async (theme) => {
      const sheet = await openCreate(390, theme);
      await settle();
      const box = sheet.getBoundingClientRect();
      expect(box.left).toBeCloseTo(0, 1);
      expect(box.width).toBeCloseTo(390, 1);
      expect(box.bottom).toBeCloseTo(window.innerHeight, 0);
      expect(getComputedStyle(sheet).borderBottomLeftRadius).toBe("0px");
      expectSecondaryCancel(sheet);
      await page.screenshot({ path: `${SHOTS}/create-profile-390-${theme}.png` });
    },
  );

  it.each(["light", "dark"])(
    "is a centred 384px card at 1440px, dismissed by a secondary Cancel (%s)",
    async (theme) => {
      const sheet = await openCreate(1440, theme);
      await settle();
      const box = sheet.getBoundingClientRect();
      expect(box.width).toBeCloseTo(384, 1);
      expect(box.left).toBeCloseTo((1440 - 384) / 2, 0);
      expectSecondaryCancel(sheet);
      await page.screenshot({ path: `${SHOTS}/create-profile-1440-${theme}.png` });
    },
  );
});
