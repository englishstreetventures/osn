import { cleanup, fireEvent, render, screen } from "@solidjs/testing-library";
import { afterEach, describe, expect, it, vi } from "vitest";

import { buttonClass } from "../src/button";
import Wordmark, { WordmarkPlaceholder } from "../src/wordmark";

afterEach(cleanup);

const BUTTON_ONLY = /(^|:)(hover|focus-visible|transition|duration|ease|motion-reduce)[:-]/;

function classesOf(el: Element | null): string[] {
  return (el?.getAttribute("class") ?? "").split(/\s+/).filter(Boolean);
}

const SIZE = /(^|:)text-ui-(xs|sm|base|md|lg|xl|2xl)$/;

function inks(el: Element | null): string[] {
  return classesOf(el).filter((c) => /(^|:)text-/.test(c) && !SIZE.test(c));
}

function renderButton(onClick = () => {}) {
  render(() => <Wordmark label="Cire — all weddings" onClick={onClick} />);
  return screen.getByRole("button");
}

function renderPlaceholder() {
  const { container } = render(() => <WordmarkPlaceholder />);
  return container.firstElementChild as HTMLElement;
}

describe("Wordmark", () => {
  it("refuses a label that does not open with the word on screen", () => {
    // @ts-expect-error -- "Home" does not open with "Cire — ".
    render(() => <Wordmark label="Home" onClick={() => {}} />);
    expect(screen.getByRole("button", { name: "Home" })).toBeTruthy();
  });

  it("calls onClick once per click", () => {
    const onClick = vi.fn();
    fireEvent.click(renderButton(onClick));
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it("never submits the form it sits in", () => {
    const onSubmit = vi.fn((event: Event) => event.preventDefault());
    render(() => (
      <form onSubmit={onSubmit}>
        <Wordmark label="Cire — your listings" onClick={() => {}} />
      </form>
    ));
    const button = screen.getByRole("button");
    expect(button.getAttribute("type")).toBe("button");
    fireEvent.click(button);
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it("draws the star in readable gold, at rest and under the pointer", () => {
    const star = renderButton().firstElementChild;
    expect(inks(star)).toEqual(["base:text-ui-accent-ink"]);
  });

  it("pulls its box left only, so its ring clears what follows it", () => {
    const margins = classesOf(renderButton()).filter((c) => /(^|:)-?m[xlr]?-/.test(c));
    expect(margins).toEqual(["base:-ml-1"]);
  });

  it("draws Button's own focus ring", () => {
    const ring = (classes: string[]) => classes.filter((c) => c.includes("focus-visible:"));
    expect(ring(classesOf(renderButton()))).toEqual(ring(buttonClass().split(/\s+/)));
  });
});

describe("WordmarkPlaceholder", () => {
  it("is hidden from assistive technology and is no control", () => {
    const copy = renderPlaceholder();
    expect(copy.tagName).toBe("SPAN");
    expect(copy.getAttribute("aria-hidden")).toBe("true");
    expect(copy.hasAttribute("role")).toBe(false);
    expect(copy.hasAttribute("tabindex")).toBe(false);
    expect(copy.querySelector("button, a, [tabindex], [role]")).toBeNull();
  });

  it("draws the button's box and glyphs, so the swap moves nothing", () => {
    const copy = renderPlaceholder();
    const copyBox = classesOf(copy);
    const copyGlyphs = copy.innerHTML;
    cleanup();
    const button = renderButton();
    expect(copyBox).toEqual(classesOf(button).filter((c) => !BUTTON_ONLY.test(c)));
    expect(copyGlyphs).toBe(button.innerHTML);
  });
});
