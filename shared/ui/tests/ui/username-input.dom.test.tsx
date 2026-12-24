import { render, cleanup, screen, fireEvent } from "@tools/solid-testing";
import { createSignal } from "solid-js";
import { describe, it, expect, afterEach, vi } from "vitest";

import { ProfileHandleInput } from "../../src/ui/profile-handle-input";
import { UsernameInput, type UsernameInputStatus } from "../../src/ui/username-input";

function renderUsername(initial = "", status?: UsernameInputStatus, invalidMessage?: string) {
  const [value, setValue] = createSignal(initial);
  const onInput = vi.fn((v: string) => setValue(v));
  render(() => (
    <UsernameInput
      id="handle"
      value={value()}
      onInput={onInput}
      status={status}
      invalidMessage={invalidMessage}
    />
  ));
  return { value, onInput };
}

describe("UsernameInput", () => {
  afterEach(() => cleanup());

  it("typing calls onInput with the raw value — the @ is decoration, not part of it", () => {
    const { onInput } = renderUsername();
    fireEvent.input(screen.getByRole("textbox"), { target: { value: "alice" } });
    expect(onInput).toHaveBeenCalledWith("alice");
  });

  it("shows nothing extra at idle (no status passed)", () => {
    renderUsername("alice");
    expect(screen.queryByText(/Checking/)).toBeNull();
    expect(screen.queryByText(/is available/)).toBeNull();
    expect(screen.queryByText(/is taken/)).toBeNull();
  });

  it("shows the checking state", () => {
    renderUsername("alice", "checking");
    expect(screen.getByText(/Checking/)).toBeTruthy();
  });

  it("shows the handle as available", () => {
    renderUsername("alice", "available");
    expect(screen.getByText("@alice is available")).toBeTruthy();
  });

  it("shows the handle as taken", () => {
    renderUsername("alice", "taken");
    expect(screen.getByText("@alice is taken")).toBeTruthy();
  });

  it("shows the caller's invalid message", () => {
    renderUsername(
      "a".repeat(31),
      "invalid",
      "1-30 chars: lowercase letters, numbers, underscores",
    );
    expect(screen.getByText(/1-30 chars/)).toBeTruthy();
  });

  it("shows a generic error when the availability check itself failed", () => {
    renderUsername("alice", "error");
    expect(screen.getByText(/Couldn.t check availability/)).toBeTruthy();
  });

  it("forwards id so an outer <label for> still associates with the input", () => {
    renderUsername();
    expect(screen.getByRole("textbox").id).toBe("handle");
  });

  it("the @ is hidden from assistive tech and not in the value", () => {
    const { onInput } = renderUsername();
    expect(screen.getByText("@").getAttribute("aria-hidden")).toBe("true");
    fireEvent.input(screen.getByRole("textbox"), { target: { value: "alice" } });
    expect(onInput).toHaveBeenLastCalledWith("alice");
    expect((screen.getByRole("textbox") as HTMLInputElement).value).toBe("alice");
  });

  it("a caller's ref and native attributes reach the input", () => {
    let got: HTMLInputElement | undefined;
    render(() => (
      <UsernameInput
        ref={(el: HTMLInputElement) => (got = el)}
        id="own"
        required
        aria-describedby="hint"
        spellcheck="false"
        enterkeyhint="go"
        value=""
        onInput={() => {}}
      />
    ));
    const input = screen.getByRole("textbox") as HTMLInputElement;
    expect(got).toBe(input);
    expect([
      input.id,
      input.required,
      input.getAttribute("aria-describedby"),
      input.getAttribute("spellcheck"),
      input.getAttribute("enterkeyhint"),
    ]).toEqual(["own", true, "hint", "false", "go"]);
  });

  it("class, size, fill and face draw the box and input as ProfileHandleInput draws them", () => {
    render(() => (
      <>
        <UsernameInput
          aria-label="username"
          class="w-40"
          size="touch"
          fill="ink"
          face="claim"
          value=""
          onInput={() => {}}
        />
        <ProfileHandleInput aria-label="handle" class="w-40" size="touch" fill="ink" face="claim" />
      </>
    ));
    const username = screen.getByRole("textbox", { name: "username" });
    const handle = screen.getByRole("textbox", { name: "handle" });
    expect([username.parentElement!.className, username.className]).toEqual([
      handle.parentElement!.className,
      handle.className,
    ]);
  });

  it("is a text field the browser fills with a saved username, unless the caller turns that off", () => {
    render(() => (
      <>
        <UsernameInput aria-label="default" value="" onInput={() => {}} />
        <UsernameInput aria-label="off" autocomplete="off" value="" onInput={() => {}} />
      </>
    ));
    const input = (name: string) => screen.getByRole("textbox", { name });
    expect([
      input("default").getAttribute("type"),
      input("default").getAttribute("autocomplete"),
      input("off").getAttribute("autocomplete"),
    ]).toEqual(["text", "username", "off"]);
  });

  it("a placeholder of one space is supplied when the caller gives none, and the caller's wins", () => {
    render(() => (
      <>
        <UsernameInput aria-label="none" value="" onInput={() => {}} />
        <UsernameInput aria-label="own" placeholder="alice" value="" onInput={() => {}} />
        <UsernameInput aria-label="empty" placeholder="" value="" onInput={() => {}} />
      </>
    ));
    const placeholder = (name: string) =>
      screen.getByRole("textbox", { name }).getAttribute("placeholder");
    expect([placeholder("none"), placeholder("own"), placeholder("empty")]).toEqual([
      " ",
      "alice",
      " ",
    ]);
  });
});
