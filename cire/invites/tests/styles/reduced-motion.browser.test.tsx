import Disclosure from "@cire/ui/disclosure";
import { Modal } from "@shared/ui/ui/modal";
import { render } from "@tools/solid-testing";
import { afterEach, describe, expect, it, onTestFinished } from "vitest";
import { commands } from "vitest/browser";

import "../../src/styles/page.css";

const emulate = (options: { reducedMotion?: "reduce" | "no-preference" }) =>
  (commands as unknown as { emulateMedia: (o: typeof options) => Promise<void> }).emulateMedia(
    options,
  );

afterEach(async () => {
  await emulate({ reducedMotion: "no-preference" });
});

describe("prefers-reduced-motion", () => {
  it("leaves animation at full length by default", async () => {
    const { container } = render(() => (
      <div class="transition-transform ease-out" style={{ "transition-duration": "500ms" }} />
    ));
    const cs = getComputedStyle(container.firstElementChild as HTMLElement);
    expect(cs.transitionDuration).toBe("0.5s");
  });

  it("clamps transitions to effectively zero when the guest asks for less motion", async () => {
    await emulate({ reducedMotion: "reduce" });
    const { container } = render(() => (
      <div class="transition-transform ease-out" style={{ "transition-duration": "500ms" }} />
    ));
    const cs = getComputedStyle(container.firstElementChild as HTMLElement);
    expect(Number.parseFloat(cs.transitionDuration)).toBeLessThan(0.001);
    expect(cs.transitionDelay).toBe("0s");
  });

  it("clamps keyframe animations too", async () => {
    await emulate({ reducedMotion: "reduce" });
    const { container } = render(() => <div />);
    const el = container.firstElementChild as HTMLElement;
    el.style.animation = "fade 2s linear";

    const cs = getComputedStyle(el);
    expect(Number.parseFloat(cs.animationDuration)).toBeLessThan(0.001);
    expect(cs.animationIterationCount).toBe("1");
  });

  it("leaves a Modal's panel its own fade, which moves nothing", async () => {
    await emulate({ reducedMotion: "reduce" });
    const { unmount } = render(() => (
      <Modal open onClose={() => {}} label="Privacy choices">
        <p>Inside</p>
      </Modal>
    ));
    onTestFinished(unmount);
    const dialog = document.querySelector("dialog");
    if (!dialog) throw new Error("no dialog rendered");
    const style = getComputedStyle(dialog);

    expect(style.transitionProperty).toBe("opacity");
    expect(Number.parseFloat(style.transitionDuration)).toBeGreaterThan(0.05);
    expect(style.transform).toBe("none");
  });

  it("keeps the spinner turning, because a frozen spinner reads as 'nothing is happening'", async () => {
    await emulate({ reducedMotion: "reduce" });
    const { container } = render(() => <div class="animate-spin" />);
    const cs = getComputedStyle(container.firstElementChild as HTMLElement);
    expect(Number.parseFloat(cs.animationDuration)).toBeGreaterThan(0.5);
    expect(cs.animationIterationCount).toBe("infinite");
  });

  it("lands a transition on its END state rather than skipping it", async () => {
    await emulate({ reducedMotion: "reduce" });
    const { container } = render(() => (
      <div
        class="origin-left scale-x-0 transition-transform"
        style={{ "transition-duration": "500ms" }}
      />
    ));
    const el = container.firstElementChild as HTMLElement;

    const ended = new Promise<boolean>((resolve) => {
      el.addEventListener("transitionend", () => resolve(true), { once: true });
      setTimeout(() => resolve(false), 1000);
    });
    el.getBoundingClientRect();
    el.classList.remove("scale-x-0");
    el.classList.add("scale-x-100");

    expect(await ended).toBe(true);
    expect(getComputedStyle(el).scale).toBe("1");
  });

  it("opens an FAQ answer at once — the `*` clamp cannot reach `::details-content`", async () => {
    const answer = () => (
      <>
        <p>Yes. Children are welcome at the ceremony and the dinner.</p>
        <p>Let us know their ages so the kitchen can plan.</p>
      </>
    );
    const { container } = render(() => (
      <div style={{ width: "360px" }}>
        <Disclosure tone="rule" summary="Can we bring our children?">
          {answer()}
        </Disclosure>
        <Disclosure tone="rule" summary="Can we bring our children?" open>
          {answer()}
        </Disclosure>
      </div>
    ));
    const [details, alreadyOpen] = container.querySelectorAll("details");
    const body = () => getComputedStyle(details!, "::details-content");
    const height = (el: Element) => el.getBoundingClientRect().height;
    const nextFrame = () => new Promise<number>((resolve) => requestAnimationFrame(resolve));
    await document.fonts.ready;
    const closed = height(details!);
    const full = height(alreadyOpen!);

    const root = document.documentElement.style;
    root.setProperty("--motion-scale", "3");
    onTestFinished(() => {
      root.removeProperty("--motion-scale");
    });
    details!.open = true;
    expect(body().transitionProperty).toBe("opacity, translate, height, overflow");
    const seconds = Number.parseFloat(body().transitionDuration);
    expect(seconds).toBeGreaterThan(0);
    const heights: number[] = [];
    for (const until = performance.now() + seconds * 1000; performance.now() < until;) {
      await nextFrame();
      heights.push(height(details!));
    }
    expect(heights.some((h) => h > closed + 1 && h < full - 1)).toBe(true);

    details!.open = false;
    await emulate({ reducedMotion: "reduce" });
    details!.open = true;
    expect(body().transitionDuration).toBe("0s");
    await nextFrame();
    expect(height(details!)).toBe(height(alreadyOpen!));
    expect(body().opacity).toBe("1");
  });
});
