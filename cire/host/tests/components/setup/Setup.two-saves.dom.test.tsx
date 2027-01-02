import { cleanup, fireEvent, screen, waitFor } from "@tools/solid-testing";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("@shared/rp-auth/solid", async () => {
  const { signedInMock } = await import("../../test-support/setup-api");
  return signedInMock();
});
vi.mock("@shared/toast", async () => {
  const { toastsMock } = await import("../../test-support/setup-api");
  return toastsMock();
});
vi.mock("@shared/realtime/solid", () => ({ useTopic: () => {} }));
vi.mock("../../../src/components/ModuleShell", () => ({
  warmPanel: () => {},
  default: (props: { weddingId: string }) => (
    <h2 tabindex="-1" data-testid="dashboard">
      {props.weddingId}
    </h2>
  ),
}));

import { inSettingsTurn } from "../../../src/lib/settings-saved";
import { settingsAccessor } from "../../../src/lib/settings-store";
import {
  BOTH_PLANS,
  type FakeApi,
  held,
  inSetup,
  json,
  profile,
} from "../../test-support/setup-api";
import {
  button,
  openPortal,
  question,
  resetPortal,
  SEALED_MS,
  setupHasHidden,
} from "../../test-support/setup-portal";

beforeAll(async () => {
  await (await import("../../../src/components/setup/load-setup")).loadSetup();
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  resetPortal();
});

const guests = () => screen.findByRole<HTMLInputElement>("spinbutton", { name: /Guests expected/ });
const expectGuests = async (value: string) =>
  fireEvent.input(await guests(), { target: { value } });

async function openSize(upgrades: typeof BOTH_PLANS) {
  const api = openPortal("/#/w/wed_a/setup/size", { weddings: [inSetup("size")], upgrades });
  await question("How big, and how much?");
  return api;
}

async function toMonthAndBack() {
  fireEvent.click(button("Back"));
  await question("When is it?");
  fireEvent.click(await screen.findByRole("button", { name: "Continue" }));
  await question("How big, and how much?");
}

const savesOf = (api: FakeApi) => api.count("PUT", /settings/);

describe("two saves of one wedding", () => {
  it("go one after the other, so the last press is the last write", async () => {
    const api = await openSize(BOTH_PLANS);
    const slow = held();
    api.next("PUT", /settings/, slow.response);
    await expectGuests("120");
    fireEvent.click(button("Continue"));
    await waitFor(() => expect(savesOf(api)).toBe(1));
    await toMonthAndBack();
    await expectGuests("90");
    fireEvent.click(button("Continue"));
    await screen.findByRole("button", { name: "Saving…" });
    expect(savesOf(api)).toBe(1);
    api.world.profile = profile({ guestCountEstimate: 120 });
    slow.answer(json({ wedding: api.world.profile }));
    await question("Which plan suits you?");
    expect(savesOf(api)).toBe(2);
    expect(api.world.profile.guestCountEstimate).toBe(90);
    expect(settingsAccessor("wed_a")()?.guestCountEstimate).toBe(90);
  });

  it("give up a save that never answers after 15 s, and send the next", async () => {
    const api = await openSize([]);
    api.next("PUT", /settings/, held().response);
    fireEvent.click(button("Back"));
    await question("When is it?");
    fireEvent.click(await screen.findByRole("radio", { name: "June" }));
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    fireEvent.click(button("Continue"));
    await vi.advanceTimersByTimeAsync(0);
    expect(savesOf(api)).toBe(1);
    location.hash = "#/w/wed_a/setup/size";
    window.dispatchEvent(new HashChangeEvent("hashchange"));
    await vi.advanceTimersByTimeAsync(1_000);
    await expectGuests("90");
    fireEvent.click(button("Open your dashboard"));
    await vi.advanceTimersByTimeAsync(13_999);
    expect(savesOf(api)).toBe(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(savesOf(api)).toBe(2);
    expect(api.writes().at(-1)).toBe('PUT /weddings/wed_a/onboarding {"completed":true}');
    await vi.advanceTimersByTimeAsync(3_000);
    vi.useRealTimers();
    await setupHasHidden(SEALED_MS);
    expect(api.world.profile.guestCountEstimate).toBe(90);
  });

  it("never send a last save whose own 15 s ran out as it waited", async () => {
    const api = await openSize([]);
    const inTheWay = held();
    const before = inSettingsTurn("wed_a", inTheWay.response);
    await expectGuests("90");
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    fireEvent.click(button("Open your dashboard"));
    await vi.advanceTimersByTimeAsync(15_000);
    expect(screen.getByRole("alert").textContent).toContain("That was not saved.");
    inTheWay.answer(json({}));
    await before;
    await vi.advanceTimersByTimeAsync(0);
    expect(api.writes()).toEqual([]);
    vi.useRealTimers();
    fireEvent.click(button("Open your dashboard"));
    await setupHasHidden(SEALED_MS);
    expect(api.world.profile.guestCountEstimate).toBe(90);
  });
});
