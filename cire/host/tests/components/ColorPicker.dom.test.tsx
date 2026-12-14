import { cleanup, fireEvent, render, screen, waitFor } from "@tools/solid-testing";
import { createSignal } from "solid-js";
import { afterEach, describe, expect, it, vi } from "vitest";

import ColorPicker from "../../src/components/ColorPicker";

const swatchOf = (name: string) =>
  screen
    .getByLabelText(name)
    .querySelector<HTMLElement>('[data-slot="color-picker-swatch"]')
    ?.style.getPropertyValue("--color-picker-color");

describe("ColorPicker", () => {
  afterEach(cleanup);

  it("renders a labelled swatch trigger and shows the current hex", () => {
    render(() => <ColorPicker label="Accent" value="#112233" onChange={() => {}} />);
    const trigger = screen.getByLabelText("Accent colour");
    expect(trigger).toBeTruthy();
    expect(trigger.textContent?.toUpperCase()).toContain("#112233");
  });

  it("renders an oklch value as its hex equivalent", async () => {
    render(() => (
      <ColorPicker label="Accent" value="oklch(74.99% 0.0854 82.08)" onChange={() => {}} />
    ));
    const trigger = screen.getByLabelText("Accent colour");
    expect(trigger.textContent?.toUpperCase()).toContain("#C9A96E");
    expect(trigger.textContent?.toUpperCase()).not.toContain("DEFAULT");

    fireEvent.click(trigger);
    const hex = (await waitFor(() => screen.getByLabelText("Hex"))) as HTMLInputElement;
    expect(hex.value.toUpperCase()).toBe("#C9A96E");
  });

  it("shows the caller's fallback colour when the value is null", () => {
    const fallback = "oklch(19.96% 0.0331 147.34)";
    render(() => (
      <>
        <ColorPicker label="Page" value={null} fallback={fallback} onChange={() => {}} />
        <ColorPicker label="Chosen" value={fallback} onChange={() => {}} />
        <ColorPicker label="Bare" value={null} onChange={() => {}} />
      </>
    ));
    expect(screen.getByLabelText("Page colour").textContent).toContain("Default");
    expect(swatchOf("Page colour")).toBeTruthy();
    expect(swatchOf("Page colour")).toBe(swatchOf("Chosen colour"));
    expect(swatchOf("Page colour")).not.toBe(swatchOf("Bare colour"));
  });

  it("falls back to the stand-in when neither the value nor the fallback parses", () => {
    render(() => (
      <>
        <ColorPicker label="Accent" value={null} fallback="rebeccapurple" onChange={() => {}} />
        <ColorPicker label="Gold" value="#D4AF37" onChange={() => {}} />
      </>
    ));
    expect(screen.getByLabelText("Accent colour").textContent).toContain("Default");
    expect(swatchOf("Accent colour")).toBeTruthy();
    expect(swatchOf("Accent colour")).toBe(swatchOf("Gold colour"));
  });

  it("shows 'Default' (not a hex) and no clear control when value is null", () => {
    render(() => <ColorPicker label="Accent" value={null} onChange={() => {}} />);
    expect(screen.getByLabelText("Accent colour").textContent).toContain("Default");
    expect(screen.queryByText("Use default")).toBeNull();
  });

  it("emits a hex string when a full hex is typed into the labelled Hex field", async () => {
    const onChange = vi.fn();
    const [value, setValue] = createSignal<string | null>("#d4af37");
    render(() => (
      <>
        <ColorPicker
          label="Accent"
          value={value()}
          onChange={(next) => {
            onChange(next);
            setValue(next);
          }}
        />
        <ColorPicker label="Typed" value="#112233" onChange={() => {}} />
      </>
    ));

    fireEvent.click(screen.getByLabelText("Accent colour"));
    const hex = await waitFor(() => screen.getByLabelText("Hex") as HTMLInputElement);
    fireEvent.input(hex, { target: { value: "#112233" } });

    await waitFor(() => expect(onChange).toHaveBeenCalledWith("#112233"));
    await waitFor(() => expect(swatchOf("Accent colour")).toBe(swatchOf("Typed colour")));
  });

  it("does not emit while the typed hex is still partial/invalid", async () => {
    const onChange = vi.fn();
    render(() => <ColorPicker label="Accent" value="#d4af37" onChange={onChange} />);

    fireEvent.click(screen.getByLabelText("Accent colour"));
    const hex = await waitFor(() => screen.getByLabelText("Hex") as HTMLInputElement);
    fireEvent.input(hex, { target: { value: "#11" } });

    expect(onChange).not.toHaveBeenCalled();
  });

  it("accepts a bare 6-digit hex pasted without the leading '#'", async () => {
    const onChange = vi.fn();
    render(() => <ColorPicker label="Accent" value={null} onChange={onChange} />);

    fireEvent.click(screen.getByLabelText("Accent colour"));
    const hex = await waitFor(() => screen.getByLabelText("Hex") as HTMLInputElement);
    fireEvent.input(hex, { target: { value: "d4af37" } });

    await waitFor(() => expect(onChange).toHaveBeenCalledWith("#D4AF37"));
  });

  it("does not emit 3/4-digit shorthand while the organiser is still typing", async () => {
    const onChange = vi.fn();
    render(() => <ColorPicker label="Accent" value="#d4af37" onChange={onChange} />);

    fireEvent.click(screen.getByLabelText("Accent colour"));
    const hex = await waitFor(() => screen.getByLabelText("Hex") as HTMLInputElement);
    fireEvent.input(hex, { target: { value: "#d4a" } });
    fireEvent.input(hex, { target: { value: "#d4af" } });
    expect(onChange).not.toHaveBeenCalled();

    fireEvent.input(hex, { target: { value: "#d4af37" } });
    await waitFor(() => expect(onChange).toHaveBeenCalledWith("#D4AF37"));
  });

  it("restores the committed colour when the field is left mid-typing", async () => {
    const onChange = vi.fn();
    render(() => <ColorPicker label="Accent" value="#d4af37" onChange={onChange} />);

    fireEvent.click(screen.getByLabelText("Accent colour"));
    const hex = await waitFor(() => screen.getByLabelText("Hex") as HTMLInputElement);
    fireEvent.input(hex, { target: { value: "#1a2" } });
    expect(onChange).not.toHaveBeenCalled();

    fireEvent.blur(hex);
    expect(onChange).not.toHaveBeenCalled();
    await waitFor(() => expect(hex.value.toUpperCase()).toBe("#D4AF37"));
  });

  it("re-prints a committed hex in canonical form on blur", async () => {
    const [value, setValue] = createSignal<string | null>("#d4af37");
    const onChange = vi.fn(setValue);
    render(() => <ColorPicker label="Accent" value={value()} onChange={onChange} />);

    fireEvent.click(screen.getByLabelText("Accent colour"));
    const hex = await waitFor(() => screen.getByLabelText("Hex") as HTMLInputElement);
    fireEvent.input(hex, { target: { value: "11aa22" } });
    await waitFor(() => expect(onChange).toHaveBeenCalledWith("#11AA22"));
    expect(hex.value).toBe("11aa22");

    fireEvent.blur(hex);
    await waitFor(() => expect(hex.value.toUpperCase()).toBe("#11AA22"));
    expect(onChange).toHaveBeenCalledTimes(1);
  });

  it("says so when it discards an incomplete entry", async () => {
    const onChange = vi.fn();
    render(() => <ColorPicker label="Accent" value="#d4af37" onChange={onChange} />);

    fireEvent.click(screen.getByLabelText("Accent colour"));
    const hex = await waitFor(() => screen.getByLabelText("Hex") as HTMLInputElement);
    fireEvent.input(hex, { target: { value: "#1a2" } });
    expect(hex.getAttribute("aria-invalid")).toBeNull();

    fireEvent.blur(hex);
    const note = await waitFor(() => screen.getByText(/Needs 6 digits/));
    expect(hex.getAttribute("aria-invalid")).toBe("true");
    expect(hex.getAttribute("aria-describedby")).toBe(note.id);
    expect(note.textContent).toContain("#D4AF37");

    fireEvent.input(hex, { target: { value: "#1a22" } });
    await waitFor(() => expect(screen.queryByText(/Needs 6 digits/)).toBeNull());
    expect(hex.getAttribute("aria-invalid")).toBeNull();
  });

  it("stays silent when a complete entry is committed and then left", async () => {
    const [value, setValue] = createSignal<string | null>("#d4af37");
    render(() => <ColorPicker label="Accent" value={value()} onChange={setValue} />);

    fireEvent.click(screen.getByLabelText("Accent colour"));
    const hex = await waitFor(() => screen.getByLabelText("Hex") as HTMLInputElement);
    fireEvent.input(hex, { target: { value: "#11aa22" } });
    fireEvent.blur(hex);

    expect(screen.queryByText(/Needs 6 digits/)).toBeNull();
    expect(hex.getAttribute("aria-invalid")).toBeNull();
  });

  it("refuses a keystroke that cannot belong to a hex code", async () => {
    const onChange = vi.fn();
    render(() => <ColorPicker label="Accent" value="#d4af37" onChange={onChange} />);

    fireEvent.click(screen.getByLabelText("Accent colour"));
    const hex = await waitFor(() => screen.getByLabelText("Hex") as HTMLInputElement);

    fireEvent.input(hex, { target: { value: "#d4af371" } });
    expect(hex.value.toUpperCase()).toBe("#D4AF37");
    fireEvent.input(hex, { target: { value: "#d4af3z" } });
    expect(hex.value.toUpperCase()).toBe("#D4AF37");
    expect(onChange).not.toHaveBeenCalled();
  });

  it("emits null when 'Use default' is clicked, beside the trigger or in the panel", async () => {
    const onChange = vi.fn();
    render(() => <ColorPicker label="Accent" value="#112233" onChange={onChange} />);
    fireEvent.click(screen.getByText("Use default"));
    expect(onChange).toHaveBeenCalledWith(null);

    fireEvent.click(screen.getByLabelText("Accent colour"));
    const panel = await waitFor(() => screen.getByRole("dialog"));
    const inside = screen.getAllByText("Use default").find((button) => panel.contains(button));
    fireEvent.click(inside!);
    expect(onChange).toHaveBeenCalledTimes(2);
    expect(onChange).toHaveBeenLastCalledWith(null);
  });

  it("reflects an external value change on the trigger, the swatch and the Hex field", async () => {
    const [value, setValue] = createSignal<string | null>("#112233");
    render(() => (
      <>
        <ColorPicker label="Accent" value={value()} onChange={() => {}} />
        <ColorPicker label="Chosen" value="#abcdef" onChange={() => {}} />
      </>
    ));
    expect(screen.getByLabelText("Accent colour").textContent?.toUpperCase()).toContain("#112233");

    setValue("#abcdef");
    await waitFor(() =>
      expect(screen.getByLabelText("Accent colour").textContent?.toUpperCase()).toContain(
        "#ABCDEF",
      ),
    );
    expect(swatchOf("Accent colour")).toBe(swatchOf("Chosen colour"));

    fireEvent.click(screen.getByLabelText("Accent colour"));
    const hex = await waitFor(() => screen.getByLabelText("Hex") as HTMLInputElement);
    expect(hex.value.toUpperCase()).toBe("#ABCDEF");
    fireEvent.input(hex, { target: { value: "#1a" } });
    fireEvent.blur(hex);
    const note = await waitFor(() => screen.getByText(/Needs 6 digits/));
    expect(note.textContent).toContain("#ABCDEF");
  });
});
