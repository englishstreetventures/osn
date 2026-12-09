import { cleanup, fireEvent, render, screen, waitFor } from "@solidjs/testing-library";
import { createSignal } from "solid-js";
import { afterEach, describe, expect, it, vi } from "vitest";

import ColorPicker from "../../src/components/ColorPicker";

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
    const { container } = render(() => (
      <ColorPicker
        label="Page"
        value={null}
        fallback="oklch(19.96% 0.0331 147.34)"
        onChange={() => {}}
      />
    ));
    expect(screen.getByLabelText("Page colour").textContent).toContain("Default");
    const swatch = container.querySelector('[aria-label="Page colour"] [style*="background"]');
    expect(swatch).not.toBeNull();
    const style = (swatch as HTMLElement).getAttribute("style") ?? "";
    expect(style.toLowerCase()).not.toContain("#d4af37");
  });

  it("falls back to the stand-in when neither the value nor the fallback parses", () => {
    render(() => (
      <ColorPicker label="Accent" value={null} fallback="rebeccapurple" onChange={() => {}} />
    ));
    expect(screen.getByLabelText("Accent colour").textContent).toContain("Default");
  });

  it("shows 'Default' (not a hex) and no clear control when value is null", () => {
    render(() => <ColorPicker label="Accent" value={null} onChange={() => {}} />);
    expect(screen.getByLabelText("Accent colour").textContent).toContain("Default");
    expect(screen.queryByText("Use default")).toBeNull();
  });

  it("emits a hex string when a full hex is typed into the labelled Hex field", async () => {
    const onChange = vi.fn();
    render(() => <ColorPicker label="Accent" value="#d4af37" onChange={onChange} />);

    fireEvent.click(screen.getByLabelText("Accent colour"));
    const hex = await waitFor(() => screen.getByLabelText("Hex") as HTMLInputElement);
    fireEvent.input(hex, { target: { value: "#112233" } });

    await waitFor(() => expect(onChange).toHaveBeenCalledWith("#112233"));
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

  it("emits null when 'Use default' is clicked", () => {
    const onChange = vi.fn();
    render(() => <ColorPicker label="Accent" value="#112233" onChange={onChange} />);
    fireEvent.click(screen.getByText("Use default"));
    expect(onChange).toHaveBeenCalledWith(null);
  });

  it("reflects an external value change on the trigger", async () => {
    const [value, setValue] = createSignal<string | null>("#112233");
    render(() => <ColorPicker label="Accent" value={value()} onChange={() => {}} />);
    expect(screen.getByLabelText("Accent colour").textContent?.toUpperCase()).toContain("#112233");

    setValue("#abcdef");
    await waitFor(() =>
      expect(screen.getByLabelText("Accent colour").textContent?.toUpperCase()).toContain(
        "#ABCDEF",
      ),
    );
  });
});
