/**
 * `Button variant="choice"`, measured in Chromium against cire's two ramps.
 *
 * A choice is one answer among several with the chosen one marked: the guest
 * sheet's Attending and Not attending, the host's preview toggle, palette
 * presets and registry pictures. Each case is one way it can fail the person
 * choosing: the answer they just gave fades while it saves, a locked answer
 * still takes a click or still reacts to the pointer, the host's busy pictures
 * stop fading, chosen and unchosen look alike, the hover stops sitting halfway
 * between the two, the chosen and a hovered answer differ by gold strength
 * alone, a chosen radio loses its ring under the pointer, a word falls under
 * 4.5:1, or a hover or a choice moves on the wrong clock.
 */

import { cleanup, render, screen } from "@solidjs/testing-library";
import type { JSX } from "solid-js";
import { afterEach, describe, expect, it } from "vitest";
import { userEvent } from "vitest/browser";

import Button from "../src/button";
import { composite, inkRatio } from "./test-support/paint";

import "./test-support/tailwind.css";

const RAMPS = ["dark", "light"] as const;
type Ramp = (typeof RAMPS)[number];

afterEach(cleanup);

function Ramp(props: { ramp?: Ramp; children: JSX.Element }) {
  return (
    <div data-ramp={props.ramp === "light" ? "light" : undefined} class="bg-ui-ground p-4">
      {props.children}
    </div>
  );
}

/** A colour as painted over the element's backdrop, as `[r, g, b]`. */
function onGround(el: Element, color: string): [number, number, number] {
  const ground = getComputedStyle(el.parentElement!).backgroundColor;
  return composite([ground, color]);
}

function distance(a: readonly number[], b: readonly number[]): number {
  return Math.hypot(...a.map((v, i) => v - b[i]!));
}

/** The colour a `box-shadow` ring paints, or `none`. */
function ringColor(el: Element): string {
  const shadow = getComputedStyle(el).boxShadow;
  if (shadow === "none") return "none";
  // Chromium writes the colour first: "oklch(… / 0.6) 0px 0px 0px 1px, …".
  const rings = shadow.split(/,(?![^(]*\))/).map((s) => s.trim());
  const visible = rings.find((r) => !r.startsWith("rgba(0, 0, 0, 0)") && !/\/ 0\)/.test(r));
  return visible ? visible.replace(/\s+-?\d+(\.\d+)?px.*$/, "") : "none";
}

/** The spread of the ring `ringColor` reads, in px, or 0. */
function ringSpread(el: Element): number {
  const shadow = getComputedStyle(el).boxShadow;
  if (shadow === "none") return 0;
  const rings = shadow.split(/,(?![^(]*\))/).map((s) => s.trim());
  const visible = rings.find((r) => !r.startsWith("rgba(0, 0, 0, 0)") && !/\/ 0\)/.test(r));
  // Offsets, blur, then the spread: the last length is the ring's width.
  const lengths = visible?.match(/-?\d+(\.\d+)?px/g) ?? [];
  return lengths.length ? Number.parseFloat(lengths.at(-1)!) : 0;
}

async function settled(el: Element) {
  await Promise.all(el.getAnimations().map((a) => a.finished));
}

/** Rest, so a later assertion can say "nothing changed". */
function look(el: Element) {
  const style = getComputedStyle(el);
  return {
    border: style.borderTopColor,
    color: style.color,
    shadow: style.boxShadow,
    opacity: style.opacity,
  };
}

describe('Button variant="choice"', () => {
  it("keeps a locked, chosen answer at full strength and swallows its click", async () => {
    let clicks = 0;
    render(() => (
      <Ramp>
        <Button
          variant="choice"
          aria-pressed="true"
          aria-disabled="true"
          onClick={() => {
            clicks += 1;
          }}
        >
          Attending
        </Button>
      </Ramp>
    ));
    const answer = screen.getByRole("button", { name: "Attending" });
    expect(getComputedStyle(answer).opacity).toBe("1");
    await userEvent.click(answer, { force: true });
    expect(clicks).toBe(0);
    expect(getComputedStyle(answer).cursor).toBe("not-allowed");
  });

  it("does not fade the unchosen answer while the pair is locked", () => {
    render(() => (
      <Ramp>
        <Button variant="choice" aria-pressed="false" aria-disabled="true">
          Not attending
        </Button>
      </Ramp>
    ));
    expect(getComputedStyle(screen.getByRole("button")).opacity).toBe("1");
  });

  it("does not answer the pointer while locked", async () => {
    render(() => (
      <Ramp>
        <Button variant="choice" aria-pressed="false" aria-disabled="true">
          Not attending
        </Button>
      </Ramp>
    ));
    const answer = screen.getByRole("button");
    const rest = look(answer);
    await userEvent.hover(answer);
    await settled(answer);
    expect(look(answer)).toEqual(rest);
  });

  it("still fades a disabled choice, as the host's busy pictures do", () => {
    render(() => (
      <Ramp>
        <Button variant="choice" size="swatch" disabled aria-label="Picture 1">
          <span class="block size-10" />
        </Button>
      </Ramp>
    ));
    expect(getComputedStyle(screen.getByRole("button")).opacity).toBe("0.4");
  });

  for (const ramp of RAMPS) {
    it(`marks the chosen answer with an edge and a ring the unchosen one lacks, ${ramp}`, () => {
      render(() => (
        <Ramp ramp={ramp}>
          <Button variant="choice" aria-pressed="true">
            Attending
          </Button>
          <Button variant="choice" aria-pressed="false">
            Not attending
          </Button>
        </Ramp>
      ));
      const chosen = screen.getByRole("button", { name: "Attending" });
      const other = screen.getByRole("button", { name: "Not attending" });
      expect(onGround(chosen, getComputedStyle(chosen).borderTopColor)).not.toEqual(
        onGround(other, getComputedStyle(other).borderTopColor),
      );
      // A ring outside the edge: the sign that is not colour alone.
      expect(ringColor(chosen)).not.toBe("none");
      expect(ringColor(other)).toBe("none");
    });

    it(`goes halfway from rest to chosen under the pointer, ${ramp}`, async () => {
      render(() => (
        <Ramp ramp={ramp}>
          <Button variant="choice" aria-pressed="true">
            Attending
          </Button>
          <Button variant="choice" aria-pressed="false">
            Not attending
          </Button>
        </Ramp>
      ));
      const chosen = screen.getByRole("button", { name: "Attending" });
      const other = screen.getByRole("button", { name: "Not attending" });
      const restEdge = onGround(other, getComputedStyle(other).borderTopColor);
      const chosenEdge = onGround(chosen, getComputedStyle(chosen).borderTopColor);
      const chosenRing = onGround(chosen, ringColor(chosen));
      await userEvent.hover(other);
      await settled(other);
      const hoverEdge = onGround(other, getComputedStyle(other).borderTopColor);
      const share = distance(restEdge, hoverEdge) / distance(restEdge, chosenEdge);
      expect(share).toBeGreaterThan(0.3);
      expect(share).toBeLessThan(0.7);
      // A ring arrives, fainter than the chosen answer's.
      expect(ringColor(other)).not.toBe("none");
      const ground = onGround(other, "transparent");
      expect(distance(ground, onGround(other, ringColor(other)))).toBeLessThan(
        distance(ground, chosenRing),
      );
      expect(inkRatio(other)).toBeGreaterThanOrEqual(4.5);
    });

    it(`holds every word at 4.5:1, chosen and not, ${ramp}`, () => {
      render(() => (
        <Ramp ramp={ramp}>
          <Button variant="choice" aria-pressed="true">
            Attending
          </Button>
          <Button variant="choice" aria-pressed="false">
            Not attending
          </Button>
        </Ramp>
      ));
      for (const name of ["Attending", "Not attending"]) {
        expect(inkRatio(screen.getByRole("button", { name }))).toBeGreaterThanOrEqual(4.5);
      }
    });
  }

  it("keeps a chosen radio's ring under the pointer", async () => {
    render(() => (
      <Ramp>
        <div role="radiogroup" aria-label="Picture">
          {/* A radio group of `Button`s, as the registry's picture picker draws
              one: the case is the `aria-checked` half of the chosen mark. */}
          {/* oxlint-disable-next-line jsx-a11y/prefer-tag-over-role */}
          <Button variant="choice" role="radio" aria-checked="true">
            Sage
          </Button>
        </div>
      </Ramp>
    ));
    const chosen = screen.getByRole("radio");
    const rest = look(chosen);
    await userEvent.hover(chosen);
    await settled(chosen);
    expect(look(chosen)).toEqual(rest);
  });

  it("keeps a chosen toggle's look under the pointer", async () => {
    render(() => (
      <Ramp>
        <Button variant="choice" aria-pressed="true">
          Attending
        </Button>
      </Ramp>
    ));
    const chosen = screen.getByRole("button");
    const rest = look(chosen);
    await userEvent.hover(chosen);
    await settled(chosen);
    expect(look(chosen)).toEqual(rest);
  });

  it("draws the chosen ring twice as wide as a hovered one, so the two differ by more than gold", async () => {
    // While the pointer rests on the unchosen answer both wear a ring. Told
    // apart by strength alone, they look alike to someone who cannot tell gold
    // strengths apart; the chosen ring's width is the mark a hover never adds.
    render(() => (
      <Ramp>
        <Button variant="choice" aria-pressed="true">
          Attending
        </Button>
        <Button variant="choice" aria-pressed="false">
          Not attending
        </Button>
        <div role="radiogroup" aria-label="Palette">
          {/* oxlint-disable-next-line jsx-a11y/prefer-tag-over-role */}
          <Button variant="choice" role="radio" aria-checked="true">
            Sage
          </Button>
          {/* oxlint-disable-next-line jsx-a11y/prefer-tag-over-role */}
          <Button variant="choice" role="radio" aria-checked="false">
            Ivory
          </Button>
        </div>
      </Ramp>
    ));
    for (const [chosenName, otherName, role] of [
      ["Attending", "Not attending", "button"],
      ["Sage", "Ivory", "radio"],
    ] as const) {
      const chosen = screen.getByRole(role, { name: chosenName });
      const other = screen.getByRole(role, { name: otherName });
      await userEvent.hover(other);
      await settled(other);
      expect(ringSpread(chosen)).toBe(2);
      expect(ringSpread(other)).toBe(1);
    }
  });

  it("keeps the chosen answer's edge apart from a hovered one's, in both ramps", async () => {
    // While the pointer rests on the unchosen answer both wear a ring; the
    // chosen one's edge and ring are the full accent, the hovered one's half.
    for (const ramp of RAMPS) {
      render(() => (
        <Ramp ramp={ramp}>
          <Button variant="choice" aria-pressed="true">
            Attending
          </Button>
          <Button variant="choice" aria-pressed="false">
            Not attending
          </Button>
        </Ramp>
      ));
      const chosen = screen.getByRole("button", { name: "Attending" });
      const other = screen.getByRole("button", { name: "Not attending" });
      await userEvent.hover(other);
      await settled(other);
      const ground = onGround(other, "transparent");
      const chosenEdge = onGround(chosen, getComputedStyle(chosen).borderTopColor);
      const hoverEdge = onGround(other, getComputedStyle(other).borderTopColor);
      // At least a third of the way from the ground to the chosen edge apart.
      expect(distance(chosenEdge, hoverEdge)).toBeGreaterThan(distance(ground, chosenEdge) / 3);
      cleanup();
    }
  });

  it("moves its hover on the fast step and its choosing on the base step, never the focus ring", () => {
    // Values apart from the fallbacks, so the tokens are what is read.
    render(() => (
      <div style={{ "--dur-fast": "70ms", "--dur-base": "170ms" }}>
        <Ramp>
          <Button variant="choice" aria-pressed="false">
            Desktop
          </Button>
          <Button variant="choice" aria-pressed="true">
            Phone
          </Button>
        </Ramp>
      </div>
    ));
    const idle = getComputedStyle(screen.getByRole("button", { name: "Desktop" }));
    expect(idle.transitionProperty.split(", ")).toEqual(
      expect.arrayContaining(["color", "background-color", "border-color", "box-shadow"]),
    );
    expect(idle.transitionProperty).not.toMatch(/outline|all/);
    expect(idle.transitionDuration).toBe("0.07s");
    // Chosen, every colour runs on the base step; the press's `scale` alone
    // keeps the fast one (`press.browser.test.tsx`).
    const chosen = getComputedStyle(screen.getByRole("button", { name: "Phone" }));
    const durations = chosen.transitionDuration.split(", ");
    const clocks = chosen.transitionProperty
      .split(", ")
      .map((property, i) => [property, durations[i]] as const)
      .filter(([property]) => property !== "scale");
    expect(clocks.length).toBeGreaterThan(0);
    expect(clocks.filter(([, duration]) => duration !== "0.17s")).toEqual([]);
  });

  it("lets a caller's plain hover class win over its own", async () => {
    render(() => (
      <Ramp>
        <Button variant="choice" class="hover:border-ui-danger">
          Phone
        </Button>
      </Ramp>
    ));
    const button = screen.getByRole("button");
    await userEvent.hover(button);
    await settled(button);
    expect(onGround(button, getComputedStyle(button).borderTopColor)).toEqual(
      onGround(button, getComputedStyle(button).getPropertyValue("--ui-danger").trim()),
    );
  });
});
