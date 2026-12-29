import { epochMilliseconds } from "@shared/temporal/now";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

import {
  awaitEventCards,
  CARD_CHUNK_TIMEOUT_MS,
  CARD_RENDER_TIMEOUT_MS,
} from "../../src/components/await-event-cards";

function sectionWithCards(count: number): HTMLElement {
  const section = document.createElement("section");
  section.innerHTML = "<div data-event-card></div>".repeat(count);
  return section;
}

describe("awaitEventCards", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("returns as soon as the cards are in the DOM", async () => {
    const section = sectionWithCards(2);
    const settled = vi.fn();
    const p = awaitEventCards(
      async () => {},
      () => section,
    ).then(settled);
    await vi.advanceTimersByTimeAsync(16);
    await p;
    expect(settled).toHaveBeenCalled();
  });

  it("waits for a chunk that resolves late, then for the cards it renders", async () => {
    let section: HTMLElement | undefined = document.createElement("section");
    let resolveChunk: () => void = () => {};
    const chunk = new Promise<void>((resolve) => {
      resolveChunk = resolve;
    });

    const settled = vi.fn();
    const p = awaitEventCards(
      () => chunk,
      () => section,
    ).then(settled);

    await vi.advanceTimersByTimeAsync(200);
    expect(settled).not.toHaveBeenCalled();

    resolveChunk();
    await vi.advanceTimersByTimeAsync(0);
    section = sectionWithCards(3);
    await vi.advanceTimersByTimeAsync(32);
    await p;
    expect(settled).toHaveBeenCalled();
  });

  it("gives up on a chunk that never resolves", async () => {
    const settled = vi.fn();
    const p = awaitEventCards(
      () => new Promise(() => {}),
      () => sectionWithCards(1),
    ).then(settled);
    await vi.advanceTimersByTimeAsync(CARD_CHUNK_TIMEOUT_MS + CARD_RENDER_TIMEOUT_MS + 100);
    await p;
    expect(settled).toHaveBeenCalled();
  });

  it("does not poll for cards after the chunk itself timed out", async () => {
    const started = epochMilliseconds();
    let finishedAt = 0;
    const p = awaitEventCards(
      () => new Promise(() => {}),
      () => sectionWithCards(1),
    ).then(() => (finishedAt = epochMilliseconds()));
    await vi.advanceTimersByTimeAsync(CARD_CHUNK_TIMEOUT_MS + CARD_RENDER_TIMEOUT_MS + 100);
    await p;
    expect(finishedAt - started).toBe(CARD_CHUNK_TIMEOUT_MS);
  });

  it("clears the chunk timeout when the chunk wins the race", async () => {
    const section = sectionWithCards(1);
    const p = awaitEventCards(
      async () => {},
      () => section,
    );
    await vi.advanceTimersByTimeAsync(16);
    await p;
    expect(vi.getTimerCount()).toBe(0);
  });

  it("gives up when the cards never render", async () => {
    const settled = vi.fn();
    const p = awaitEventCards(
      async () => {},
      () => document.createElement("section"),
    ).then(settled);
    await vi.advanceTimersByTimeAsync(CARD_RENDER_TIMEOUT_MS - 20);
    expect(settled).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(40);
    await p;
    expect(settled).toHaveBeenCalled();
  });

  it("gives up when there is no section at all", async () => {
    const settled = vi.fn();
    const p = awaitEventCards(
      async () => {},
      () => undefined,
    ).then(settled);
    await vi.advanceTimersByTimeAsync(CARD_RENDER_TIMEOUT_MS + 100);
    await p;
    expect(settled).toHaveBeenCalled();
  });

  it("swallows a rejected chunk instead of failing the reveal", async () => {
    const settled = vi.fn();
    const p = awaitEventCards(
      async () => {
        throw new Error("offline");
      },
      () => sectionWithCards(1),
    ).then(settled);
    await vi.advanceTimersByTimeAsync(16);
    await p;
    expect(settled).toHaveBeenCalled();
  });
});
