import { cleanup, fireEvent, render, screen, waitFor } from "@tools/solid-testing";
import { createSignal } from "solid-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@shared/rp-auth/solid", async () => {
  const { rpAuthSolidMock } = await import("../test-support/mocks");
  return rpAuthSolidMock();
});

vi.mock("../../src/lib/api", async () => {
  const { organiserApiMock } = await import("../test-support/mocks");
  return organiserApiMock();
});

import HandleSearch from "../../src/components/HandleSearch";
import { authFetchMock, resetOrganiserMocks } from "../test-support/mocks";

const LONGER_THAN_THE_DEBOUNCE_MS = 1000;

function Form() {
  const [handle, setHandle] = createSignal("");
  return (
    <form onSubmit={(e) => e.preventDefault()}>
      <HandleSearch label="Musubi handle" value={handle()} onValue={(value) => setHandle(value)}>
        <button type="submit">Send</button>
      </HandleSearch>
    </form>
  );
}

const type = (value: string) =>
  fireEvent.input(screen.getByRole("combobox", { name: "Musubi handle" }), { target: { value } });
const send = () => fireEvent.click(screen.getByRole("button", { name: "Send" }));

describe("a handle sent while its search is still to answer", () => {
  let searches: (AbortSignal | null | undefined)[];

  beforeEach(() => {
    resetOrganiserMocks();
    searches = [];
    authFetchMock.mockImplementation((_url: string, init?: RequestInit) => {
      searches.push(init?.signal);
      return new Promise<Response>(() => {});
    });
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    render(() => <Form />);
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  it("never asks, when it is sent before the search has gone", () => {
    type("al");
    send();
    vi.advanceTimersByTime(LONGER_THAN_THE_DEBOUNCE_MS);
    expect(searches).toEqual([]);
  });

  it("drops the search that is out", () => {
    type("al");
    vi.advanceTimersByTime(LONGER_THAN_THE_DEBOUNCE_MS);
    expect(searches.map((signal) => signal?.aborted)).toEqual([false]);
    send();
    expect(searches.map((signal) => signal?.aborted)).toEqual([true]);
  });
});

describe("what a search found, for somebody who cannot see the list", () => {
  const PEOPLE = [
    { profileId: "usr_ali", handle: "ali", displayName: "Ali Khan" },
    { profileId: "usr_alina", handle: "alina", displayName: null },
  ];
  const answer = (profiles: unknown[], status = 200) =>
    authFetchMock.mockResolvedValueOnce(new Response(JSON.stringify({ profiles }), { status }));
  const said = () => document.querySelector("[aria-live=polite]")?.textContent;

  beforeEach(() => {
    resetOrganiserMocks();
    render(() => <Form />);
  });
  afterEach(cleanup);

  it("says how many people were found, and that nobody was", async () => {
    answer(PEOPLE);
    type("al");
    await waitFor(() => expect(said()).toBe("2 people found"));
    answer(PEOPLE.slice(0, 1));
    type("ali");
    expect(said()).toBe("");
    await waitFor(() => expect(said()).toBe("1 person found"));
    answer([]);
    type("alix");
    await waitFor(() => expect(said()).toBe("Nobody found"));
    expect(screen.queryByRole("listbox")).toBeNull();
  });

  it("says the connections it offers before a letter is typed", async () => {
    answer(PEOPLE);
    fireEvent.focus(screen.getByRole("combobox", { name: "Musubi handle" }));
    await waitFor(() => expect(said()).toBe("2 of your Musubi connections"));
  });

  it("opens no list, and says nothing, once the field has been left", async () => {
    let respond!: (response: Response) => void;
    authFetchMock.mockReturnValueOnce(new Promise<Response>((resolve) => (respond = resolve)));
    const field = screen.getByRole("combobox", { name: "Musubi handle" });
    fireEvent.focus(field);
    fireEvent.blur(field);
    respond(new Response(JSON.stringify({ profiles: PEOPLE })));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(field.getAttribute("aria-expanded")).toBe("false");
    expect(said()).toBe("");
    fireEvent.focus(field);
    expect(await screen.findAllByRole("option")).toHaveLength(2);
    expect(authFetchMock).toHaveBeenCalledTimes(1);
  });

  it("says nothing of a search that failed, and drops what it said once somebody is chosen", async () => {
    answer([], 500);
    type("al");
    await waitFor(() => expect(authFetchMock).toHaveBeenCalledTimes(1));
    expect(said()).toBe("");
    answer(PEOPLE);
    type("ali");
    await waitFor(() => expect(said()).toBe("2 people found"));
    fireEvent.click(await screen.findByRole("option", { name: /@alina/ }));
    const field = screen.getByRole<HTMLInputElement>("combobox", { name: "Musubi handle" });
    await waitFor(() => expect(field.value).toBe("alina"));
    expect(said()).toBe("");
    expect(field.getAttribute("aria-expanded")).toBe("false");
  });
});
