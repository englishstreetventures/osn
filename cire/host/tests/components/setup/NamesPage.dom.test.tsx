import { cleanup, fireEvent, screen } from "@tools/solid-testing";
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

import { inSetup, json } from "../../test-support/setup-api";
import { button, hash, openPortal, question, resetPortal } from "../../test-support/setup-portal";

beforeAll(async () => {
  await (await import("../../../src/components/setup/load-setup")).loadSetup();
});

afterEach(() => {
  cleanup();
  resetPortal();
});

const field = (name: string) => screen.getByRole<HTMLInputElement>("textbox", { name });
const type = (name: string, value: string) => fireEvent.input(field(name), { target: { value } });

async function newWedding() {
  const api = openPortal("/#/weddings/new");
  await question("Whose wedding is it?");
  return api;
}

describe("the names of a new wedding", () => {
  it("fills the first name with the whole profile name, and posts the two as one title", async () => {
    const api = await newWedding();
    expect(field("Your name").value).toBe("Mia Chen");
    type("Your partner’s name", " Sam ");
    fireEvent.click(button("Continue"));
    await question("Planning together?");
    expect(api.writes()).toEqual(['POST /weddings {"displayName":"Mia Chen & Sam"}']);
  });

  it.each([
    ["Your name", "Enter your name."],
    ["Your partner’s name", "Enter your partner’s name."],
  ])("sends nothing while %s is empty, and says so at the field", async (name, words) => {
    const api = await newWedding();
    type("Your partner’s name", "Sam");
    type(name, "  ");
    fireEvent.click(button("Continue"));
    expect(screen.getByText(words).closest('[role="alert"]')).toBeTruthy();
    expect(field(name).getAttribute("aria-invalid")).toBe("true");
    expect(document.activeElement).toBe(field(name));
    expect(api.writes()).toEqual([]);
  });

  it("says a failed create on the page, keeps the names, and tries again", async () => {
    const api = await newWedding();
    api.next("POST", /^\/weddings$/, () => json({ error: "internal" }, 500));
    type("Your partner’s name", "Sam");
    fireEvent.click(button("Continue"));
    expect((await screen.findByRole("alert")).textContent).toContain("That was not saved.");
    expect(field("Your partner’s name").value).toBe("Sam");
    fireEvent.click(button("Continue"));
    await question("Planning together?");
    expect(api.world.weddings).toHaveLength(1);
  });

  it.each<[string, () => Response]>([
    [
      "a dropped connection",
      () => {
        throw new TypeError("Failed to fetch");
      },
    ],
    ["a 500", () => json({ error: "internal" }, 500)],
    ["a 502 with no JSON", () => new Response("Bad gateway", { status: 502 })],
  ])("takes up the wedding a lost answer had made, rather than making two: %s", async (_, lost) => {
    const api = await newWedding();
    api.next("POST", /^\/weddings$/, () => {
      api.world.weddings = [inSetup("partner", { id: "wed_lost", displayName: "Mia Chen & Sam" })];
      return lost();
    });
    type("Your partner’s name", "Sam");
    fireEvent.click(button("Continue"));
    await screen.findByRole("alert");
    fireEvent.click(button("Continue"));
    await question("Planning together?");
    expect(hash()).toBe("#/w/wed_lost/setup/partner");
    expect(api.count("POST", /^\/weddings$/)).toBe(1);
  });

  it("creates one wedding for two quick presses", async () => {
    const api = await newWedding();
    type("Your partner’s name", "Sam");
    fireEvent.click(button("Continue"));
    fireEvent.click(screen.getByRole("button", { name: /Continue|Saving/ }));
    await question("Planning together?");
    expect(api.world.weddings).toHaveLength(1);
  });
});

describe("the names, coming back", () => {
  const back = async (displayName: string) => {
    const api = openPortal("/#/w/wed_a/setup/names", {
      weddings: [inSetup("month", { displayName })],
    });
    await question("Whose wedding is it?");
    return api;
  };

  it("shows both names and the invite link they made", async () => {
    await back("Mia & Sam");
    expect(field("Your name").value).toBe("Mia");
    expect(field("Your partner’s name").value).toBe("Sam");
    expect(screen.getByText(/\/cire\/invite\?slug=mia-sam/)).toBeTruthy();
  });

  it.each(["Mia & Sam & Jo", "The Chens"])(
    "shows %s, which is not two names, in one",
    async (title) => {
      const api = await back(title);
      expect(field("Wedding name").value).toBe(title);
      type("Wedding name", " ");
      fireEvent.click(button("Continue"));
      expect(screen.getByText("Give the wedding a name.")).toBeTruthy();
      expect(api.writes()).toEqual([]);
    },
  );

  it("saves a changed title, and moves no step back", async () => {
    const api = await back("Mia & Sam");
    type("Your name", "Mia C");
    fireEvent.click(button("Continue"));
    await question("Planning together?");
    expect(api.writes()[0]).toBe('PUT /weddings/wed_a/settings {"displayName":"Mia C & Sam"}');
    expect(api.world.weddings[0]?.setup).toEqual({ step: "month" });
  });

  it("saves the old title again when it was changed and the step was not saved", async () => {
    const api = await back("Mia & Sam");
    api.next("PUT", /onboarding/, () => json({}, 500));
    type("Your partner’s name", "Samuel");
    fireEvent.click(button("Continue"));
    await screen.findByRole("alert");
    expect(api.world.profile.displayName).toBe("Mia & Samuel");
    type("Your partner’s name", "Sam");
    fireEvent.click(button("Continue"));
    await question("Planning together?");
    expect(api.world.profile.displayName).toBe("Mia & Sam");
  });

  it("saves no title that did not change", async () => {
    const api = await back("Mia & Sam");
    fireEvent.click(button("Continue"));
    await question("Planning together?");
    expect(api.count("PUT", /settings/)).toBe(0);
  });
});
