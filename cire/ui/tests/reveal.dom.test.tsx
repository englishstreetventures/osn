import { cleanup, render, screen } from "@tools/solid-testing";
import { createSignal, flush } from "solid-js";
import { afterEach, describe, expect, it } from "vitest";

import Reveal from "../src/reveal";

afterEach(cleanup);

describe("Reveal", () => {
  it("keeps the content out of the document while closed", () => {
    render(() => (
      <Reveal when={false}>
        <input aria-label="Anything else" />
      </Reveal>
    ));
    expect(screen.queryByLabelText("Anything else")).toBeNull();
  });

  it("puts the content in the document when open", () => {
    render(() => (
      <Reveal when={true}>
        <input aria-label="Anything else" />
      </Reveal>
    ));
    expect(screen.getByLabelText("Anything else")).toBeTruthy();
  });

  it("keeps the same wrapper element across a toggle", () => {
    const [open, setOpen] = createSignal(false);
    const { container } = render(() => (
      <Reveal when={open()}>
        <input aria-label="Anything else" />
      </Reveal>
    ));
    const before = container.firstElementChild;
    setOpen(true);
    flush();
    expect(container.firstElementChild).toBe(before);
  });

  it("opens on the app's panel token, not a duration of its own", () => {
    const { container } = render(() => (
      <Reveal when={false}>
        <input aria-label="Anything else" />
      </Reveal>
    ));
    const wrapper = container.firstElementChild as HTMLElement;
    expect(wrapper.className.split(/\s+/).filter((c) => c.includes("duration-"))).toEqual([
      "duration-(--dur-base,200ms)",
    ]);
  });

  it("opens on the slow token alone at the slow pace", () => {
    const { container } = render(() => (
      <Reveal when={false} pace="slow">
        <input aria-label="Anything else" />
      </Reveal>
    ));
    const wrapper = container.firstElementChild as HTMLElement;
    expect(wrapper.className.split(/\s+/).filter((c) => c.includes("duration-"))).toEqual([
      "duration-(--dur-slow,320ms)",
    ]);
  });

  it("only opens the track when it is open", () => {
    const [open, setOpen] = createSignal(false);
    const { container } = render(() => (
      <Reveal when={open()}>
        <input aria-label="Anything else" />
      </Reveal>
    ));
    const wrapper = container.firstElementChild as HTMLElement;
    expect(wrapper.className).toContain("grid-rows-[0fr]");
    expect(wrapper.className).not.toContain("grid-rows-[1fr]");
    setOpen(true);
    flush();
    expect(wrapper.className).toContain("grid-rows-[1fr]");
    expect(wrapper.className).not.toContain("grid-rows-[0fr]");
  });
});
