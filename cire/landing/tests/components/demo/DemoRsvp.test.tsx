import { cleanup, fireEvent, render, waitFor, within } from "@tools/solid-testing";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { DemoRsvp } from "../../../src/components/demo/DemoRsvp";

vi.mock("../../../src/components/demo/Modal.motion", () => ({
  modalEnter: vi.fn(),
  modalExit: vi.fn(() => Promise.resolve()),
}));

function fieldsetFor(name: string): HTMLElement {
  const legends = document.querySelectorAll("legend");
  for (const l of legends) {
    if ((l.textContent ?? "").includes(name)) {
      return l.closest("fieldset") as HTMLElement;
    }
  }
  throw new Error(`fieldset for ${name} not found`);
}

describe("DemoRsvp", () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  beforeEach(() => {
    vi.stubGlobal("fetch", vi.fn());
  });

  it("opens an interactive RSVP modal that announces it won't be saved", async () => {
    const { getAllByText, getByText, getByRole } = render(() => <DemoRsvp />);

    fireEvent.click(getAllByText("Respond")[0]!);

    await waitFor(() => expect(getByRole("dialog")).toBeTruthy());
    expect(getByText(/won.t be saved/i)).toBeTruthy();
  });

  it("blocks submit until everyone in the party has answered", async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);
    const { getAllByText, getByText } = render(() => <DemoRsvp />);

    fireEvent.click(getAllByText("Respond")[0]!);
    await waitFor(() => expect(getByText("Send RSVP")).toBeTruthy());

    fireEvent.click(getByText("Send RSVP"));

    await waitFor(() =>
      expect(getByText("Please respond for everyone in your party.")).toBeTruthy(),
    );
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("opens the next event's sheet with no error and no answers left from the last", async () => {
    const { getAllByText, getByText, queryByText, getByRole } = render(() => <DemoRsvp />);

    fireEvent.click(getAllByText("Respond")[0]!);
    await waitFor(() => expect(getByText("Send RSVP")).toBeTruthy());
    fireEvent.click(within(fieldsetFor("Amara")).getByRole("button", { name: "Attending" }));
    fireEvent.click(getByText("Send RSVP"));
    await waitFor(() =>
      expect(getByText("Please respond for everyone in your party.")).toBeTruthy(),
    );
    fireEvent.click(getByText("Cancel"));
    await waitFor(() => expect(queryByText("Send RSVP")).toBeNull());

    fireEvent.click(getAllByText("Respond")[1]!);
    await waitFor(() =>
      expect(within(getByRole("dialog")).getByText(/The Reception/)).toBeTruthy(),
    );

    expect(queryByText("Please respond for everyone in your party.")).toBeNull();
    const pressed = ["Amara", "Sam"].flatMap((name) =>
      within(fieldsetFor(name))
        .getAllByRole("button", { name: /attending/i })
        .map((button) => button.getAttribute("aria-pressed")),
    );
    expect(pressed).toEqual(["false", "false", "false", "false"]);
  });

  it("closes the sheet on Cancel", async () => {
    const { getAllByText, getByText, queryByText } = render(() => <DemoRsvp />);

    fireEvent.click(getAllByText("Respond")[0]!);
    await waitFor(() => expect(getByText("Send RSVP")).toBeTruthy());

    fireEvent.click(getByText("Cancel"));
    await waitFor(() => expect(queryByText("Send RSVP")).toBeNull());
  });

  it("marks the pressed answer, and only it, whichever is pressed", async () => {
    const { getAllByText, getByText } = render(() => <DemoRsvp />);

    fireEvent.click(getAllByText("Respond")[0]!);
    await waitFor(() => expect(getByText("Send RSVP")).toBeTruthy());

    const amara = within(fieldsetFor("Amara"));
    const attending = amara.getByRole("button", { name: "Attending" });
    const declined = amara.getByRole("button", { name: "Not attending" });
    const pressed = () => [attending, declined].map((b) => b.getAttribute("aria-pressed"));
    expect(pressed()).toEqual(["false", "false"]);

    fireEvent.click(attending);
    expect(pressed()).toEqual(["true", "false"]);

    fireEvent.click(declined);
    expect(pressed()).toEqual(["false", "true"]);
  });

  it("offers the dietary picker only to a member marked attending", async () => {
    const { getAllByText, getByText } = render(() => <DemoRsvp />);

    fireEvent.click(getAllByText("Respond")[0]!);
    await waitFor(() => expect(getByText("Send RSVP")).toBeTruthy());

    const amara = within(fieldsetFor("Amara"));
    expect(amara.queryByRole("group", { name: /Dietary requirements for Amara/i })).toBeNull();

    fireEvent.click(amara.getByText("Attending"));
    await waitFor(() =>
      expect(amara.getByRole("group", { name: /Dietary requirements for Amara/i })).toBeTruthy(),
    );

    expect(
      within(fieldsetFor("Sam")).queryByRole("group", { name: /Dietary requirements for Sam/i }),
    ).toBeNull();
  });

  it("asks the picker to wrap its pills from `md:`, as the real sheet does", async () => {
    const { getAllByText, getByText } = render(() => <DemoRsvp />);
    fireEvent.click(getAllByText("Respond")[0]!);
    await waitFor(() => expect(getByText("Send RSVP")).toBeTruthy());
    const amara = within(fieldsetFor("Amara"));
    fireEvent.click(amara.getByText("Attending"));

    const picker = await waitFor(() =>
      amara.getByRole("group", { name: /Dietary requirements for Amara/i }),
    );
    const track = picker.firstElementChild as HTMLElement;
    expect(track.className.split(/\s+/)).toEqual(
      expect.arrayContaining(["overflow-x-auto", "md:overflow-x-visible", "md:flex-col"]),
    );
  });

  it("reveals the free-text box only when Other is picked, and keeps what was typed", async () => {
    const { getAllByText, getByText } = render(() => <DemoRsvp />);

    fireEvent.click(getAllByText("Respond")[0]!);
    await waitFor(() => expect(getByText("Send RSVP")).toBeTruthy());

    const amara = within(fieldsetFor("Amara"));
    fireEvent.click(amara.getByText("Attending"));
    await waitFor(() => expect(amara.getByRole("checkbox", { name: "Vegan" })).toBeTruthy());

    fireEvent.click(amara.getByRole("checkbox", { name: "Vegan" }));
    expect((amara.getByRole("checkbox", { name: "Vegan" }) as HTMLInputElement).checked).toBe(true);
    expect(amara.queryByLabelText(/Anything else/i)).toBeNull();

    fireEvent.click(amara.getByRole("checkbox", { name: "Other" }));
    const box = await amara.findByLabelText(/Anything else/i);
    fireEvent.input(box, { target: { value: "no onion or garlic" } });

    fireEvent.click(amara.getByRole("checkbox", { name: "Other" }));
    await waitFor(() => expect(amara.queryByLabelText(/Anything else/i)).toBeNull());

    fireEvent.click(amara.getByRole("checkbox", { name: "Other" }));
    const reopened = (await amara.findByLabelText(/Anything else/i)) as HTMLInputElement;
    expect(reopened.value).toBe("no onion or garlic");
  });

  it("confirms with a no-op message and never calls the network on a valid submit", async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);
    const { getAllByText, getByText } = render(() => <DemoRsvp />);

    fireEvent.click(getAllByText("Respond")[0]!);
    await waitFor(() => expect(getByText("Send RSVP")).toBeTruthy());

    fireEvent.click(within(fieldsetFor("Amara")).getByText("Attending"));
    fireEvent.click(within(fieldsetFor("Sam")).getByText("Not attending"));

    fireEvent.click(getByText("Send RSVP"));

    await waitFor(() => expect(getByText(/That.s the feeling/i)).toBeTruthy());
    expect(getByText(/nothing is saved/i)).toBeTruthy();
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});
