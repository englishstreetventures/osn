import { cleanup, fireEvent, render, screen, waitFor } from "@tools/solid-testing";
import { createSignal } from "solid-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { GuestEmailBox } from "../../src/components/GuestEmailBox";
import type { FamilyMember, MailDelivery, MemberMail } from "../../src/components/types";

const ada: FamilyMember = {
  guestId: "g-ada",
  firstName: "Ada",
  lastName: "Okafor",
  nickname: null,
  eventIds: [],
};
const own = { address: "ada@example.test", source: "guest" as const };

let fetchMock: ReturnType<typeof vi.fn>;

beforeEach(() => {
  fetchMock = vi.fn();
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

async function noteAfterSaving(
  answer: Record<string, unknown>,
  { restartFrom, closed = false }: { restartFrom?: MailDelivery; closed?: boolean } = {},
): Promise<string | null> {
  const [mail, setMail] = createSignal<MemberMail>(
    restartFrom === undefined
      ? { email: null, delivery: null }
      : { email: own, delivery: restartFrom },
  );
  render(() => (
    <GuestEmailBox
      apiUrl="https://api.test"
      member={ada}
      mail={mail()}
      closed={closed}
      onChange={setMail}
      onMemberRequired={() => {}}
    />
  ));
  const button = restartFrom === undefined ? "Add email" : "Start emails again";
  if (restartFrom === undefined) {
    fireEvent.input(screen.getByLabelText("Your email, Ada"), { target: { value: own.address } });
  } else {
    fireEvent.click(screen.getByRole("button", { name: button }));
  }
  fireEvent.click(await screen.findByRole("checkbox", { name: /emails about this wedding/ }));
  fetchMock.mockResolvedValueOnce(Response.json({ email: own, ...answer }));
  fireEvent.click(screen.getByRole("button", { name: button }));
  await waitFor(() => expect(screen.getByText("ada@example.test")).toBeTruthy());
  return screen.getByRole("status").textContent;
}

const COMING = "Saved. You should get an email in the next 10 minutes.";
const ACCOUNT =
  "Saved. While your musubi account is linked, any wedding emails go to its email address.";

describe("what the box says once an address is saved", () => {
  it("promises an email only when the API says one is coming", async () => {
    expect(await noteAfterSaving({ emailComing: true })).toBe(COMING);
    cleanup();
    expect(await noteAfterSaving({})).toBe("Saved.");
    cleanup();
    expect(await noteAfterSaving({ emailComing: "true" })).toBe("Saved.");
  });

  it.each([
    ["is not JSON", () => new Response("<html>")],
    ["is null", () => Response.json(null)],
    ["is a number", () => Response.json(7)],
  ])("says the save worked, and promises nothing, when the answer %s", async (_, answer) => {
    render(() => (
      <GuestEmailBox
        apiUrl="https://api.test"
        member={ada}
        mail={{ email: null, delivery: null }}
        onChange={() => {}}
        onMemberRequired={() => {}}
      />
    ));
    fireEvent.input(screen.getByLabelText("Your email, Ada"), { target: { value: own.address } });
    fireEvent.click(screen.getByRole("checkbox", { name: /emails about this wedding/ }));
    fetchMock.mockResolvedValueOnce(answer());
    fireEvent.click(screen.getByRole("button", { name: "Add email" }));
    await waitFor(() => expect(screen.getByRole("status").textContent).toBe("Saved."));
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("says when the request to confirm comes, and promises none when none does", async () => {
    expect(await noteAfterSaving({ emailComing: true, delivery: "unsubscribed" })).toBe(
      "We’ll ask you by email to confirm this address, once a day at most. No other wedding email comes to it until you do.",
    );
    cleanup();
    expect(await noteAfterSaving({ delivery: "unsubscribed" })).toBe(
      "Saved. No wedding email comes to this address until it is confirmed by email.",
    );
  });

  it("sends a linked member to their account's address, whatever else the API says", async () => {
    expect(await noteAfterSaving({ delivery: "account" })).toBe(ACCOUNT);
    cleanup();
    expect(await noteAfterSaving({ delivery: "account", emailComing: true })).toBe(ACCOUNT);
  });

  it("keeps saying who can start emails somebody else stopped", async () => {
    expect(
      await noteAfterSaving({ delivery: "stopped", emailComing: true }, { restartFrom: "stopped" }),
    ).toMatch(/^These emails are still stopped\./);
  });

  it("says an address was asked for again, and that an email comes only when it does", async () => {
    expect(await noteAfterSaving({ emailComing: true }, { restartFrom: "stopped" })).toBe(COMING);
    cleanup();
    expect(await noteAfterSaving({}, { restartFrom: "stopped" })).toBe(
      "Saved. You’ve asked for wedding emails to this address again.",
    );
  });

  it("adds that RSVPs have closed after the deadline", async () => {
    expect(
      await noteAfterSaving({ emailComing: true }, { restartFrom: "stopped", closed: true }),
    ).toBe(`${COMING} RSVPs have closed, so we can’t take a new email address.`);
  });
});
