import { cleanup, fireEvent, render, screen } from "@tools/solid-testing";
import "@testing-library/jest-dom/vitest";
import { afterEach, describe, expect, it, vi } from "vitest";

import HouseholdCodes from "../../src/components/HouseholdCodes";
import type { CodeStyle } from "../../src/lib/wedding-summary";

afterEach(cleanup);

const section = () => screen.queryByRole("region", { name: "Household codes" });
const link = () => screen.queryByRole("link", { name: "Change the codes' style" });

describe("the household codes' style, in Settings", () => {
  it.each([
    ["secure", "Secure. Longer codes that are harder to guess."],
    ["simple", "Simple. Shorter, friendlier codes — easy to read aloud or type."],
  ] as const)("names the %s style in its own words, without recommending one", (style, words) => {
    render(() => <HouseholdCodes style={style} />);
    expect(section()).toHaveTextContent(words);
    expect(section()).not.toHaveTextContent("Recommended");
  });

  it.each([
    ["secure", "Style for new codes: Secure."],
    ["simple", "Style for new codes: Simple."],
  ] as const)("says that %s is the style of codes to come", (style, words) => {
    render(() => <HouseholdCodes style={style} />);
    expect(section()).toHaveTextContent(words);
  });

  it("leads an owner to the codes page through the dashboard", () => {
    const onOpen = vi.fn();
    render(() => (
      <HouseholdCodes style="secure" codesPage={{ href: "#/w/wed_1/invite/codes", onOpen }} />
    ));
    expect(link()).toHaveAttribute("href", "#/w/wed_1/invite/codes");
    const press = new MouseEvent("click", { bubbles: true, cancelable: true });
    fireEvent(link()!, press);
    expect(press.defaultPrevented).toBe(true);
    expect(onOpen).toHaveBeenCalledTimes(1);
  });

  it("has no link without a page to lead to", () => {
    render(() => <HouseholdCodes style="secure" />);
    expect(section()).toBeInTheDocument();
    expect(link()).toBeNull();
  });

  it.each([undefined, "ornate", "toString"])("draws nothing for %s", (style) => {
    render(() => (
      <HouseholdCodes
        style={style as CodeStyle | undefined}
        codesPage={{ href: "#/w/wed_1/invite/codes", onOpen: () => {} }}
      />
    ));
    expect(section()).toBeNull();
    expect(link()).toBeNull();
  });
});
