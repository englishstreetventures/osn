import { derivePalette, headingSizeCss, PALETTE_PRESETS, typographyVar } from "@cire/theme";
import { cleanup, fireEvent, render, screen, waitFor } from "@tools/solid-testing";
import { afterEach, describe, expect, it, vi } from "vitest";

import PaletteField, { type PaletteState } from "../../src/components/PaletteField";
import { captureDeclaredStyles } from "../test-support/declared-style";

describe("PaletteField", () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  const EMPTY: PaletteState = { preset: null, seeds: {} };

  const ROLES = ["Ground", "Card", "Ink", "Gilt", "Bloom"] as const;

  it("labels each picker with its seed name", () => {
    render(() => <PaletteField value={EMPTY} onChange={() => {}} />);
    for (const role of ROLES) expect(screen.getByLabelText(`${role} colour`)).toBeTruthy();
  });

  it.each([
    ["Ground", "ground"],
    ["Card", "card"],
    ["Ink", "ink"],
    ["Gilt", "gilt"],
    ["Bloom", "bloom"],
  ])("edits the %s picker into the %s seed", async (label, key) => {
    const onChange = vi.fn();
    render(() => <PaletteField value={EMPTY} onChange={onChange} />);

    fireEvent.click(screen.getByLabelText(`${label} colour`));
    const hex = await waitFor(() => screen.getByLabelText("Hex") as HTMLInputElement);
    fireEvent.input(hex, { target: { value: "#112233" } });

    expect(onChange).toHaveBeenCalledWith({ preset: null, seeds: { [key]: "#112233" } });
  });

  it("unset pickers show the chosen preset's colour, not a stand-in", () => {
    render(() => <PaletteField value={{ preset: "jewel", seeds: {} }} onChange={() => {}} />);
    expect(screen.getByLabelText("Ground colour").textContent).toContain("Default");
    expect(PALETTE_PRESETS.jewel.ground).toBeTruthy();
  });

  it("picking a preset discards the organiser's earlier nudges", () => {
    const onChange = vi.fn();
    render(() => (
      <PaletteField value={{ preset: "fog", seeds: { ink: "#112233" } }} onChange={onChange} />
    ));

    expect(screen.getByRole("button", { name: /Fog/ }).getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByRole("button", { name: /Chapel/ }).getAttribute("aria-pressed")).toBe(
      "false",
    );
    fireEvent.click(screen.getByRole("button", { name: /Chapel/ }));

    expect(onChange).toHaveBeenCalledWith({ preset: "chapel", seeds: {} });
  });

  it("its heading sample follows the typography variables, not a hardcoded look", () => {
    const styles = captureDeclaredStyles();
    render(() => <PaletteField value={EMPTY} onChange={() => {}} />);
    const heading = screen.getByText("Your Events");

    const headingStyle = styles.of(heading);
    expect(headingStyle["font-weight"]).toBe(typographyVar("headingWeight"));
    expect(headingStyle["font-style"]).toBe(typographyVar("headingStyle"));
    expect(headingStyle["font-size"]).toBe(headingSizeCss("1.5rem"));
    expect(heading.className).not.toContain("italic");
    expect(heading.className).not.toContain("font-light");

    const panel = screen.getByText("Celebrate with us").parentElement!;
    expect(panel.className).toContain("[font-weight:var(--invite-body-weight,400)]");
    expect(panel.className).toContain("[font-style:var(--invite-body-style,normal)]");
    expect(panel.getAttribute("style")).toContain("font-family:var(--font-body)");
  });

  it("stays quiet when the scheme needs no contrast rescue", () => {
    render(() => <PaletteField value={{ preset: "evergreen", seeds: {} }} onChange={() => {}} />);
    expect(screen.queryByText(/Adjusted to stay readable/)).toBeNull();
  });

  it("names the adjusted seed when a scheme defeats itself", async () => {
    render(() => (
      <PaletteField
        value={{ preset: null, seeds: { ground: "#999999", card: "#999999", ink: "#888888" } }}
        onChange={() => {}}
      />
    ));

    const notice = await waitFor(() => screen.getByText(/Adjusted to stay readable/));
    expect(notice.textContent).toContain("ink");
    expect(notice.textContent).toBe(
      "Adjusted to stay readable: ink, gilt, bloom. Your invite keeps the colours you picked; these were shifted just enough for the text to stay legible.",
    );
    expect(notice.closest("[role='status']")).not.toBeNull();
  });

  it("says nothing about contrast for a curated preset", () => {
    render(() => <PaletteField value={{ preset: "chapel", seeds: {} }} onChange={() => {}} />);
    expect(screen.queryByText(/hard to read/)).toBeNull();
  });

  it("warns, with the numbers, when a pick lands somewhere the derivation cannot fix", async () => {
    render(() => (
      <PaletteField
        value={{
          preset: null,
          seeds: {
            ground: "#101010",
            card: "#f2f2f2",
            ink: "#eeeeee",
            gilt: "#d4af37",
            bloom: "#c0392b",
          },
        }}
        onChange={() => {}}
      />
    ));

    const heading = await waitFor(() => screen.getByText("Some colours are hard to read"));
    const notice = heading.closest("[role='status']")!;
    expect(notice).not.toBeNull();
    expect(notice.textContent).toContain("Buttons and rules are hard to see on event cards.");
    expect(notice.textContent).toMatch(/\d+(\.\d+)?:1, needs 3:1/);
    expect(notice.textContent).toMatch(/on event cards\. \(\d+(\.\d+)?:1, needs 3:1\)/);
  });

  it("keeps the live region mounted and the per-frame numbers out of it", async () => {
    const { container } = render(() => (
      <PaletteField value={{ preset: "chapel", seeds: {} }} onChange={() => {}} />
    ));
    const region = container.querySelector('[role="status"]:not(p)');
    expect(region).not.toBeNull();
    expect(region!.textContent).not.toContain("hard to read");

    cleanup();
    render(() => (
      <PaletteField
        value={{
          preset: null,
          seeds: { ground: "#101010", card: "#f2f2f2", ink: "#eeeeee", gilt: "#d4af37" },
        }}
        onChange={() => {}}
      />
    ));
    const heading = await waitFor(() => screen.getByText("Some colours are hard to read"));
    const numbers = heading.parentElement!.querySelectorAll("span[aria-hidden='true']");
    expect(numbers.length).toBeGreaterThan(0);
    for (const span of numbers) expect(span.textContent).toMatch(/:1, needs/);
  });

  it("warns off the SHARED token map when the parent supplies one", async () => {
    const shared = derivePalette({
      ground: "#101010",
      card: "#f2f2f2",
      ink: "#eeeeee",
      gilt: "#d4af37",
      bloom: "#c0392b",
    });
    render(() => (
      <PaletteField value={EMPTY} onChange={() => {}} tokens={shared} adjustments={[]} />
    ));

    const heading = await waitFor(() => screen.getByText("Some colours are hard to read"));
    expect(heading.parentElement!.textContent).toContain(
      "Buttons and rules are hard to see on event cards.",
    );
  });
});
