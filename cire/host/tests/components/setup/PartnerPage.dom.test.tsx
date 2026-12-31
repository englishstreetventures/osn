import { cleanup, fireEvent, screen } from "@tools/solid-testing";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

const felt = vi.hoisted(() => vi.fn());
vi.mock("../../../src/lib/touch-feedback", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../src/lib/touch-feedback")>()),
  haptic: felt,
}));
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

import { inSetup, json } from "../../test-support/setup-api";
import { button, openPortal, question, resetPortal } from "../../test-support/setup-portal";

beforeAll(async () => {
  await (await import("../../../src/components/setup/load-setup")).loadSetup();
});

afterEach(() => {
  felt.mockReset();
  cleanup();
  resetPortal();
});

async function open(
  step: "partner" | "month" = "partner",
  hosts?: { osnProfileId: string; handle: string; role: string }[],
) {
  const api = openPortal("/#/w/wed_a/setup/partner", {
    weddings: [inSetup(step)],
    ...(hosts ? { hosts } : undefined),
  });
  await question("Planning together?");
  return api;
}

const handle = () =>
  screen.getByRole<HTMLInputElement>("combobox", { name: "Sam’s Musubi handle" });

function add(name: string) {
  fireEvent.input(handle(), { target: { value: name } });
  fireEvent.click(button("Add Sam"));
}

const confirm = async () =>
  fireEvent.click(await screen.findByRole("button", { name: "Yes, add them as an owner" }));

describe("the partner page", () => {
  it("asks before it adds an owner, then goes on", async () => {
    const api = await open();
    add("sam");
    expect(await screen.findByText("Add @sam as an owner?")).toBeTruthy();
    expect(api.writes()).toEqual([]);
    await confirm();
    await question("Where are you based?");
    expect(api.writes()).toEqual([
      'POST /weddings/wed_a/hosts {"handle":"@sam","role":"owner"}',
      'PUT /weddings/wed_a/onboarding {"step":"country"}',
    ]);
  });

  it("adds nobody when the question is cancelled, and keeps the handle", async () => {
    const api = await open();
    add("sam");
    fireEvent.click(await screen.findByRole("button", { name: "Cancel" }));
    expect(api.writes()).toEqual([]);
    expect(handle().value).toBe("sam");
  });

  it("says an empty handle at the field, and asks nothing", async () => {
    const api = await open();
    add("  ");
    expect(screen.getByText("Enter a Musubi handle, like @alice.")).toBeTruthy();
    expect(document.activeElement).toBe(handle());
    expect(api.writes()).toEqual([]);
  });

  it("says a refused handle as the Hosts panel does, and keeps it", async () => {
    const api = await open();
    api.next("POST", /hosts/, () => json({ error: "No Musubi account with that handle" }, 404));
    add("nobody");
    await confirm();
    expect(await screen.findByText("No Musubi account found for @nobody.")).toBeTruthy();
    expect(handle().value).toBe("nobody");
    expect(api.count("PUT", /onboarding/)).toBe(0);
    expect(felt.mock.calls).toEqual([["reject"]]);
  });

  it("does not add the same person twice when only the step failed", async () => {
    const api = await open();
    api.next("PUT", /onboarding/, () => json({}, 500));
    add("sam");
    await confirm();
    await screen.findByRole("alert");
    fireEvent.click(button("Continue"));
    await question("Where are you based?");
    expect(api.count("POST", /hosts/)).toBe(1);
  });

  describe("when the answer to adding them was lost, and the next try says they are here", () => {
    async function again(role: string) {
      const api = await open();
      api.next("POST", /hosts/, () => {
        api.world.hosts = [...api.world.hosts, { osnProfileId: "usr_x", handle: "sam", role }];
        throw new TypeError("Failed to fetch");
      });
      api.next("POST", /hosts/, () => json({ error: "already_host" }, 409));
      add("Sam");
      await confirm();
      await screen.findByText(/That was not saved/);
      fireEvent.click(await screen.findByRole("button", { name: "Add Sam" }));
      await confirm();
      return api;
    }

    it("goes on where they are an owner", async () => {
      const api = await again("owner");
      await question("Where are you based?");
      expect(api.count("PUT", /onboarding/)).toBe(1);
    });

    it("says they are here already where they are not one", async () => {
      const api = await again("editor");
      expect(await screen.findByText("They are already part of this wedding.")).toBeTruthy();
      expect(api.count("PUT", /onboarding/)).toBe(0);
    });
  });

  it("skips without adding anybody", async () => {
    const api = await open();
    fireEvent.input(handle(), { target: { value: "sam" } });
    fireEvent.click(button("Skip for now"));
    await question("Where are you based?");
    expect(api.writes()).toEqual(['PUT /weddings/wed_a/onboarding {"step":"country"}']);
  });

  it("names the owner already added, on a later visit", async () => {
    await open("month", [
      { osnProfileId: "usr_owner", handle: "mia", role: "owner" },
      { osnProfileId: "usr_x", handle: "sam", role: "owner" },
    ]);
    expect(await screen.findByText(/@sam/)).toBeTruthy();
    expect(screen.queryByRole("combobox")).toBeNull();
    fireEvent.click(button("Continue"));
    await question("Where are you based?");
  });
});
