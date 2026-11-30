// @vitest-environment happy-dom
import { cleanup, render, screen } from "@solidjs/testing-library";
import { createSignal } from "solid-js";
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
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
    expect(screen.getByRole("alert").textContent).toContain("Your profiles didn't load.");
    setRetrying(false);
    expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy();
  });
});
