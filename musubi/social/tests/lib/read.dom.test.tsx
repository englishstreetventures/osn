import { cleanup, render } from "@tools/solid-testing";
import { createSignal, flush } from "solid-js";
import { afterEach, describe, expect, it, vi } from "vitest";

import { createRead, type Read } from "../../src/lib/read";

afterEach(() => cleanup());

function mount<S, T>(
  source: () => S | null | undefined | false,
  fetch: (source: S) => Promise<T>,
): Read<T> {
  let read: Read<T> | undefined;
  render(() => {
    const made = createRead(source, fetch);
    read = made;
    return (
      <output>
        {String(made() ?? "")} {made.state()}
      </output>
    );
  });
  if (!read) throw new Error("createRead did not run");
  return read;
}

describe("createRead", () => {
  it("fetches nothing when its source re-runs to the same key", async () => {
    const [tick, setTick] = createSignal(0);
    const fetch = vi.fn((key: string) => Promise.resolve(`${key} answered`));
    const read = mount(() => {
      tick();
      return "evt_a";
    }, fetch);
    await vi.waitFor(() => expect(read()).toBe("evt_a answered"));

    setTick(1);
    flush();
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(read.loading()).toBe(false);
    expect(read.state()).toBe("ready");
  });

  it("drops the last value when the read for a new key fails", async () => {
    const [key, setKey] = createSignal("evt_a");
    const read = mount(key, (k) =>
      k === "evt_a" ? Promise.resolve("event A") : Promise.reject(new Error("offline")),
    );
    await vi.waitFor(() => expect(read()).toBe("event A"));

    setKey("evt_b");
    flush();
    await vi.waitFor(() => expect(read.state()).toBe("errored"));
    expect(read()).toBeUndefined();
    expect(read.error()).toBeInstanceOf(Error);
  });

  it("keeps the value when a reread of the same key fails", async () => {
    let fail = false;
    const read = mount(
      () => "evt_a",
      () => (fail ? Promise.reject(new Error("offline")) : Promise.resolve("event A")),
    );
    await vi.waitFor(() => expect(read()).toBe("event A"));

    fail = true;
    await read.reread();
    expect(read.state()).toBe("errored");
    expect(read()).toBe("event A");
  });

  it("keeps the value when a key rebuilt with the same fields fails", async () => {
    const [tick, setTick] = createSignal(0);
    let fail = false;
    const read = mount(
      () => {
        tick();
        return { id: "evt_a", viewer: null };
      },
      () => (fail ? Promise.reject(new Error("offline")) : Promise.resolve("event A")),
    );
    await vi.waitFor(() => expect(read()).toBe("event A"));

    fail = true;
    setTick(1);
    flush();
    await vi.waitFor(() => expect(read.state()).toBe("errored"));
    expect(read()).toBe("event A");
  });
});
