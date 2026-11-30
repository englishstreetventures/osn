/**
 * `NoticeAction`: the underlined button that ends an error line — "Try again"
 * after "Your profiles didn't load.", "Lost your passkey?" after a failed
 * sign-in.
 *
 * Each guarantee here is a computed style or a browser behaviour a DOM shim
 * does not have: the ink it inherits from the notice rather than paints, the
 * underline at rest, its weight against the sentence's, a click that submits
 * no form around it, and the focus mark from the keyboard alone, in a contrast
 * theme too.
 */

import { render, screen } from "@solidjs/testing-library";
import { describe, expect, it, vi } from "vitest";
import { commands, page, userEvent } from "vitest/browser";

import { Button } from "../src/ui/button";
import { Notice, NoticeAction, type NoticeTone } from "../src/ui/notice";

import "./test-support/tailwind.css";

const emulateMedia = (options: { forcedColors: "active" | "none" }) =>
  (
    commands as unknown as {
      emulateMedia: (o: { forcedColors: "active" | "none" }) => Promise<void>;
    }
  ).emulateMedia(options);

const shot = (name: string) => `__screenshots__/notice-action.browser.test.tsx/${name}.png`;

/** A failed load's line, as the apps draw it, in `tone`. */
function Line(props: { tone: NoticeTone; onRetry?: () => void }) {
  return (
    <Notice tone={props.tone} size="inline" data-testid="line">
      Your profiles didn't load.{" "}
      <NoticeAction onClick={props.onRetry ?? (() => {})}>Try again</NoticeAction>
    </Notice>
  );
}

/** The element the notice's words sit in, which carries the tone's ink. */
const words = () => screen.getByTestId("line");

describe("NoticeAction's look", () => {
  it.each(["danger", "warn", "info"] as const)("keeps the %s line's ink", (tone) => {
    render(() => <Line tone={tone} />);
    const action = screen.getByRole("button", { name: "Try again" });
    expect(getComputedStyle(action).color).toBe(getComputedStyle(words()).color);
  });

  it("is underlined at rest, 4px under the text", () => {
    render(() => <Line tone="danger" />);
    const style = getComputedStyle(screen.getByRole("button", { name: "Try again" }));
    expect(style.textDecorationLine).toBe("underline");
    expect(style.textUnderlineOffset).toBe("4px");
  });

  it("is set at 500 in a sentence at 400, in the sentence's size", () => {
    render(() => <Line tone="danger" />);
    const action = getComputedStyle(screen.getByRole("button", { name: "Try again" }));
    const line = getComputedStyle(words());
    expect(line.fontWeight).toBe("400");
    expect(action.fontWeight).toBe("500");
    expect(action.fontSize).toBe(line.fontSize);
  });

  it("is a pointer, with no box of its own", () => {
    render(() => <Line tone="danger" />);
    const style = getComputedStyle(screen.getByRole("button", { name: "Try again" }));
    expect(style.cursor).toBe("pointer");
    expect(style.backgroundColor).toBe("rgba(0, 0, 0, 0)");
    expect([style.paddingTop, style.paddingRight, style.paddingBottom, style.paddingLeft]).toEqual([
      "0px",
      "0px",
      "0px",
      "0px",
    ]);
  });
});

describe("NoticeAction's press", () => {
  it("calls its handler with nothing, and submits no form it sits in", async () => {
    const onRetry = vi.fn();
    const onSubmit = vi.fn((event: SubmitEvent) => event.preventDefault());
    render(() => (
      <form onSubmit={onSubmit}>
        <Line tone="danger" onRetry={onRetry} />
      </form>
    ));
    const action = screen.getByRole("button", { name: "Try again" });
    expect(action.getAttribute("type")).toBe("button");
    await userEvent.click(action);
    action.focus();
    await userEvent.keyboard("{Enter}");
    expect(onRetry).toHaveBeenCalledTimes(2);
    expect(onRetry.mock.calls).toEqual([[], []]);
    expect(onSubmit).not.toHaveBeenCalled();
  });
});

describe("NoticeAction's focus", () => {
  /** Tab from the plain button before `target` onto it. */
  async function tabOnto(target: HTMLElement) {
    const before = target.closest("[data-testid=frame]")?.querySelector("button");
    if (!(before instanceof HTMLButtonElement)) throw new Error("no button before the target");
    before.focus();
    await userEvent.keyboard("{Tab}");
    expect(document.activeElement).toBe(target);
    expect(target.matches(":focus-visible")).toBe(true);
    for (const animation of document.getAnimations()) animation.finish();
    return getComputedStyle(target);
  }

  function Frames() {
    return (
      <>
        <div data-testid="frame" style={{ padding: "12px", display: "inline-block" }}>
          <button type="button">Before</button>
          <Line tone="danger" />
        </div>
        <div data-testid="frame">
          <button type="button">Before</button>
          <Button>Save</Button>
        </div>
      </>
    );
  }

  it("rings keyboard focus as Button does", async () => {
    render(() => <Frames />);
    const action = screen.getByRole("button", { name: "Try again" });
    const ring = (await tabOnto(action)).boxShadow;
    expect(ring).not.toBe("none");
    expect(getComputedStyle(action).outlineStyle).toBe("none");
    await page.screenshot({ path: shot("focus"), element: screen.getAllByTestId("frame")[0] });
    expect((await tabOnto(screen.getByRole("button", { name: "Save" }))).boxShadow).toBe(ring);
  });

  it("draws a 2px outline in a contrast theme, which drops the ring", async () => {
    await emulateMedia({ forcedColors: "active" });
    render(() => <Frames />);
    const style = await tabOnto(screen.getByRole("button", { name: "Try again" }));
    expect([style.outlineStyle, style.outlineWidth, style.outlineOffset]).toEqual([
      "solid",
      "2px",
      "2px",
    ]);
    await page.screenshot({
      path: shot("focus-forced-colours"),
      element: screen.getAllByTestId("frame")[0],
    });
  });

  it("draws no mark on a pointer press", async () => {
    render(() => <Line tone="danger" />);
    const action = screen.getByRole("button", { name: "Try again" });
    await userEvent.click(action);
    expect(document.activeElement).toBe(action);
    expect(action.matches(":focus-visible")).toBe(false);
    const style = getComputedStyle(action);
    expect(style.boxShadow).toBe("none");
    expect(style.outlineStyle).toBe("none");
  });
});
