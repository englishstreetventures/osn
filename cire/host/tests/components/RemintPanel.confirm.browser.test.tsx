import { cleanup, render, screen, waitFor } from "@tools/solid-testing";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { userEvent } from "vitest/browser";

import "../../src/styles/global.css";

const { authFetch } = vi.hoisted(() => ({ authFetch: vi.fn() }));
vi.mock("@shared/rp-auth/solid", () => ({
  useAuth: () => ({ authFetch, activeProfileId: () => "usr_me" }),
}));

import RemintPanel from "../../src/components/RemintPanel";
import { __resetHouseholdsCache } from "../../src/lib/households-store";

const HOUSEHOLD = {
  familyId: "fam_a",
  publicId: "SHARMA-1",
  familyName: "Sharma",
  guestCount: 2,
  codeSharedAt: 1_700_000_000_000,
  firstOpenedAt: null,
  deactivatedAt: null,
};

const held = () => {
  let answer!: (res: Response) => void;
  const response = new Promise<Response>((resolve) => (answer = resolve));
  return { answer, response };
};
const REMINTED = { codeStyle: "simple", reminted: 1 };

let remint = held();
let households: () => Response | Promise<Response>;

beforeEach(() => {
  remint = held();
  households = () => Response.json([HOUSEHOLD]);
  authFetch.mockImplementation(async (url: string) =>
    url.endsWith("/remint") ? remint.response : households(),
  );
});

afterEach(() => {
  cleanup();
  __resetHouseholdsCache();
  authFetch.mockReset();
});

const button = (name: string) => screen.getByRole<HTMLButtonElement>("button", { name });
const wordsOf = (el: Element, attribute: string) =>
  document.getElementById(el.getAttribute(attribute) ?? "")?.textContent ?? "";

async function painted(name: string) {
  await waitFor(() => button(name));
  await new Promise(requestAnimationFrame);
  await new Promise(requestAnimationFrame);
}

async function openByKey() {
  render(() => <RemintPanel weddingId="wed_a" />);
  await waitFor(() => expect(button("Re-mint all codes").disabled).toBe(false));
  button("Re-mint all codes").focus();
  await userEvent.keyboard("{Enter}");
  return screen.findByRole("group", { name: /Re-mint 1 household code in/ });
}

describe("the re-mint confirmation, from the keyboard", () => {
  it("takes the focus as it opens, named by its question and described by its warning", async () => {
    const box = await openByKey();
    expect(document.activeElement).toBe(box);
    expect(wordsOf(box, "aria-describedby")).toContain(
      "1 household has already been sent its code.",
    );
    await userEvent.keyboard("{Tab}");
    expect(document.activeElement).toBe(button("Yes, re-mint"));
  });

  it("gives the focus back to the button when it is cancelled", async () => {
    await openByKey();
    button("Cancel").focus();
    await userEvent.keyboard("{Enter}");
    await waitFor(() => expect(document.activeElement).toBe(button("Re-mint all codes")));
  });

  it("gives the focus back to the button once the codes are re-minted", async () => {
    await openByKey();
    button("Yes, re-mint").focus();
    await userEvent.keyboard("{Enter}");
    await painted("Re-minting…");
    remint.answer(Response.json(REMINTED));
    await waitFor(() => expect(document.activeElement).toBe(button("Re-mint all codes")));
  });

  it("keeps the focus where it was pressed when the re-mint fails", async () => {
    await openByKey();
    const pressed = button("Yes, re-mint");
    pressed.focus();
    await userEvent.keyboard("{Enter}");
    await painted("Re-minting…");
    expect(document.activeElement).toBe(pressed);
    remint.answer(Response.json({}, { status: 500 }));
    await waitFor(() => expect(pressed.textContent).toBe("Yes, re-mint"));
    expect(document.activeElement).toBe(pressed);
  });

  it("refuses a second press, and Cancel, while the re-mint is out", async () => {
    const box = await openByKey();
    await userEvent.dblClick(button("Yes, re-mint"));
    await painted("Re-minting…");
    await userEvent.keyboard("{Enter}");
    await userEvent.click(button("Cancel"), { force: true });
    await painted("Re-minting…");
    expect(authFetch.mock.calls.filter(([url]) => url.endsWith("/remint"))).toHaveLength(1);
    expect(box.isConnected).toBe(true);
  });

  it("speaks the counts a read brings, in a live region that was there before it", async () => {
    render(() => <RemintPanel weddingId="wed_a" />);
    await waitFor(() => expect(button("Re-mint all codes").disabled).toBe(false));
    const read = held();
    households = () => read.response;
    await userEvent.click(button("Re-mint all codes"));
    const region = document.querySelector('[aria-live="polite"][aria-atomic="true"]')!;
    expect(region.textContent).toContain("1 household has already been sent its code.");

    read.answer(Response.json([HOUSEHOLD, { ...HOUSEHOLD, familyId: "fam_b", publicId: "B-1" }]));
    await waitFor(() =>
      expect(region.textContent).toContain("2 households have already been sent their codes."),
    );
    expect(region.textContent).toContain("Re-mint all 2 household codes in the simple style?");
    expect(region.isConnected).toBe(true);
  });
});
