// @vitest-environment happy-dom
import { cleanup, render, screen } from "@tools/solid-testing";
import { createSignal, flush } from "solid-js";
import { afterEach, describe, expect, it } from "vitest";

import { LoadFailed } from "../src/LoadFailed";

afterEach(cleanup);

describe("LoadFailed while a retry is out", () => {
  it("takes Try again away and keeps the line, so clicks never stack", () => {
    const [retrying, setRetrying] = createSignal(false);
    render(() => (
      <LoadFailed
        lead="Your profiles didn't load."
        error={new Error("boom")}
        onRetry={() => {}}
        retrying={retrying()}
      />
    ));
    expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy();
    setRetrying(true);
    flush();
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
    expect(screen.getByRole("alert").textContent).toContain("Your profiles didn't load.");
    setRetrying(false);
    flush();
    expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy();
  });

  it("keeps focus on the line while Try again is away, and hands it back", () => {
    const [retrying, setRetrying] = createSignal(false);
    render(() => (
      <LoadFailed
        lead="Your profiles didn't load."
        error={new Error("boom")}
        onRetry={() => setRetrying(true)}
        retrying={retrying()}
      />
    ));
    const action = screen.getByRole("button", { name: "Try again" });
    action.focus();
    action.click();
    flush();
    const line = screen.getByRole("alert").parentElement;
    expect(document.activeElement).toBe(line);
    setRetrying(false);
    flush();
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Try again" }));
  });

  it("takes no focus when Try again did not hold it", () => {
    const [retrying, setRetrying] = createSignal(false);
    render(() => (
      <>
        <button type="button">Elsewhere</button>
        <LoadFailed
          lead="Your profiles didn't load."
          error={new Error("boom")}
          onRetry={() => {}}
          retrying={retrying()}
        />
      </>
    ));
    const elsewhere = screen.getByRole("button", { name: "Elsewhere" });
    elsewhere.focus();
    setRetrying(true);
    flush();
    setRetrying(false);
    flush();
    expect(document.activeElement).toBe(elsewhere);
  });
});
