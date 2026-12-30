// WARNING: keep each value prop a condition written in the JSX. Hoisted into a function it compiles to no memo, and the test proves nothing.
import { cleanup, render, screen, waitFor } from "@tools/solid-testing";
import { createRenderEffect, createSignal, flush } from "solid-js";
import { afterEach, describe, expect, it } from "vitest";
import { commands, userEvent } from "vitest/browser";

import { Button } from "../src/ui/button";
import { Checkbox } from "../src/ui/checkbox";
import { Orb } from "../src/ui/orb";
import { OtpInput } from "../src/ui/otp-input";
import { RadioGroup, RadioGroupItem } from "../src/ui/radio-group";
import { Switch } from "../src/ui/switch";

import "./test-support/tailwind.css";

type Media = { reducedMotion?: "reduce" | "no-preference" };
const emulate = (media: Media) =>
  (commands as unknown as { emulateMedia: (m: Media) => Promise<void> }).emulateMedia(media);

afterEach(async () => {
  cleanup();
  await emulate({ reducedMotion: "no-preference" });
});

const frames = async (count: number) => {
  for (let i = 0; i < count; i++) {
    await new Promise((resolve) => requestAnimationFrame(resolve));
  }
};

function PutBack(props: { holder: () => HTMLElement | undefined; state: boolean }) {
  createRenderEffect(
    () => props.holder(),
    (holder) => {
      for (const input of holder?.querySelectorAll("input") ?? []) input.checked = props.state;
    },
  );
  return null;
}

describe("Checkbox and Switch with a condition for `checked`", () => {
  const parts = [
    { kind: "drawn checkbox", role: "checkbox" },
    { kind: "native checkbox", role: "checkbox" },
    { kind: "switch", role: "switch" },
  ] as const;

  for (const { kind, role } of parts) {
    for (const start of [true, false]) {
      it(`${kind}, ${start ? "on" : "off"}: shows the value at mount and follows it`, () => {
        const [open, setOpen] = createSignal(start);
        const [mine] = createSignal(true);
        let holder: HTMLDivElement | undefined;
        render(() => (
          <div ref={holder}>
            {kind === "switch" ? (
              <Switch checked={open() && mine()} label="Part" />
            ) : (
              <Checkbox
                box={kind === "native checkbox" ? "native" : "drawn"}
                checked={open() && mine()}
                label="Part"
              />
            )}
            <PutBack holder={() => holder} state={!start} />
          </div>
        ));
        flush();
        const input = screen.getByRole(role) as HTMLInputElement;
        expect(input.checked).toBe(start);
        for (const next of [!start, start]) {
          setOpen(next);
          flush();
          expect(input.checked).toBe(next);
        }
      });
    }

    it(`${kind}: a refused click keeps the value`, async () => {
      const [open] = createSignal(true);
      const [mine] = createSignal(false);
      const asked: boolean[] = [];
      render(() =>
        kind === "switch" ? (
          <Switch checked={open() && mine()} onChange={(v) => asked.push(v)} label="Part" />
        ) : (
          <Checkbox
            box={kind === "native checkbox" ? "native" : "drawn"}
            checked={open() && mine()}
            onChange={(v) => asked.push(v)}
            label="Part"
          />
        ),
      );
      const input = screen.getByRole(role) as HTMLInputElement;
      await userEvent.click(screen.getByText("Part"));
      expect(asked).toEqual([true]);
      expect(input.checked).toBe(false);
    });
  }
});

describe("RadioGroup with conditions for `value` and `name`", () => {
  const radios = () => screen.getAllByRole("radio") as HTMLInputElement[];
  const chosen = () => radios().map((radio) => radio.checked);

  it("chooses the value at mount and follows it", () => {
    const [second, setSecond] = createSignal(false);
    const [a] = createSignal("a");
    const [b] = createSignal("b");
    const [named] = createSignal(true);
    const [name] = createSignal("seat");
    let holder: HTMLDivElement | undefined;
    render(() => (
      <div ref={holder}>
        <RadioGroup
          value={second() ? b() : a()}
          name={named() ? name() : undefined}
          aria-label="Pick"
        >
          <RadioGroupItem value="a" label="A" />
          <RadioGroupItem value="b" label="B" />
        </RadioGroup>
        <PutBack holder={() => holder} state={true} />
      </div>
    ));
    flush();
    expect(radios().map((radio) => radio.name)).toEqual(["seat", "seat"]);
    expect(chosen()).toEqual([true, false]);
    setSecond(true);
    flush();
    expect(chosen()).toEqual([false, true]);
    setSecond(false);
    flush();
    expect(chosen()).toEqual([true, false]);
  });

  it("keeps the value when a click is refused", async () => {
    const [second] = createSignal(false);
    const [a] = createSignal("a");
    const [b] = createSignal("b");
    const asked: string[] = [];
    render(() => (
      <RadioGroup value={second() ? b() : a()} onChange={(v) => asked.push(v)} aria-label="Pick">
        <RadioGroupItem value="a" label="A" />
        <RadioGroupItem value="b" label="B" />
      </RadioGroup>
    ));
    await userEvent.click(screen.getByText("B"));
    expect(asked).toEqual(["b"]);
    expect(chosen()).toEqual([true, false]);
  });
});

describe("Button with a condition for `busy`", () => {
  it("mounts idle and follows the value", () => {
    const [saving, setSaving] = createSignal(false);
    const [mine] = createSignal(true);
    render(() => <Button busy={saving() && mine()}>Save</Button>);
    flush();
    const button = screen.getByRole("button", { name: "Save" });
    expect(button.getAttribute("aria-busy")).toBeNull();
    setSaving(true);
    flush();
    expect(button.getAttribute("aria-busy")).toBe("true");
    expect(button.getAttribute("aria-disabled")).toBe("true");
    setSaving(false);
    flush();
    expect(button.getAttribute("aria-busy")).toBeNull();
  });
});

describe("OtpInput with a condition for `autofocus`", () => {
  it("mounts and focuses the first box", async () => {
    const [empty] = createSignal(true);
    const [ready] = createSignal(true);
    render(() => (
      <OtpInput value="" onChange={() => {}} autofocus={empty() && ready()} aria-label="Code" />
    ));
    flush();
    await waitFor(() => expect(document.activeElement).toBe(screen.getAllByRole("textbox")[0]));
  });
});

describe("Orb with conditions for `size` and `state`", () => {
  const canvases = () => [...document.querySelectorAll("canvas")];
  const pixels = (canvas: HTMLCanvasElement) =>
    canvas.getContext("2d")!.getImageData(0, 0, canvas.width, canvas.height).data.join();

  it("draws the values at mount and follows them", async () => {
    await emulate({ reducedMotion: "reduce" });
    const [other, setOther] = createSignal(false);
    const [small] = createSignal(20 as const);
    const [large] = createSignal(64 as const);
    const [working] = createSignal("working" as const);
    const [searching] = createSignal("searching" as const);
    render(() => (
      <>
        <Orb size={other() ? small() : large()} state={other() ? searching() : working()} />
        <Orb size={64} state="working" />
        <Orb size={20} state="searching" />
      </>
    ));
    await frames(3);
    const [conditional, atStart, afterwards] = canvases();
    expect(conditional.getBoundingClientRect().width).toBe(64);
    expect(pixels(conditional)).toBe(pixels(atStart));
    setOther(true);
    flush();
    await frames(3);
    expect(conditional.getBoundingClientRect().width).toBe(20);
    expect(pixels(conditional)).toBe(pixels(afterwards));
  });
});
