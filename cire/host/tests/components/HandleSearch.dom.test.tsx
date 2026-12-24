import { cleanup, fireEvent, render, screen } from "@tools/solid-testing";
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
