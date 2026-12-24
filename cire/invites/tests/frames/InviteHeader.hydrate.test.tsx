import { runInThisContext } from "node:vm";

import startIsland from "@astrojs/solid-js/client.js";
import type { FrameId } from "@cire/invite-frames";
import { within } from "@tools/solid-testing";
import { afterEach, beforeAll, expect, inject, it, vi } from "vitest";

import {
  HERO_FALLBACK_TITLE,
  setReturningHousehold,
  WELCOME_BACK,
} from "../../src/components/returning-household";
import AtelierInviteHeader from "../../src/frames/atelier/InviteHeader";
import ClassicInviteHeader from "../../src/frames/classic/InviteHeader";
import GalaInviteHeader from "../../src/frames/gala/InviteHeader";

const HEADERS = {
  classic: ClassicInviteHeader,
  gala: GalaInviteHeader,
  atelier: AtelierInviteHeader,
} satisfies Record<FrameId, unknown>;

const served = inject("untitledHeaders");

beforeAll(() => {
  runInThisContext(inject("hydrationScript").replace(/^<script>|<\/script>.*$/g, ""));
});

afterEach(() => {
  for (const island of document.querySelectorAll("astro-island")) {
    island.dispatchEvent(new CustomEvent("astro:unmount"));
    island.remove();
  }
  setReturningHousehold(false);
});

const isHidden = (title: HTMLElement) => ({
  invisible: title.classList.contains("invisible"),
  ariaHidden: title.getAttribute("aria-hidden"),
});

it.each(Object.keys(HEADERS) as FrameId[])(
  "%s: a returning household's title turns to the welcome when the served hero hydrates",
  async (frame) => {
    const { html, renderId, props } = served[frame];
    const island = document.createElement("astro-island");
    island.setAttribute("ssr", "");
    island.dataset.solidRenderId = renderId;
    island.innerHTML = html;
    document.body.append(island);

    const firstVisit = within(island).getByText(HERO_FALLBACK_TITLE);
    const welcome = within(island).getByText(WELCOME_BACK);
    expect(isHidden(firstVisit)).toEqual({ invisible: false, ariaHidden: null });
    expect(isHidden(welcome)).toEqual({ invisible: true, ariaHidden: "true" });

    setReturningHousehold(true);
    await startIsland(island)(HEADERS[frame], props, {}, { client: "load" });

    await vi.waitFor(() =>
      expect(isHidden(welcome)).toEqual({ invisible: false, ariaHidden: null }),
    );
    expect(isHidden(firstVisit)).toEqual({ invisible: true, ariaHidden: "true" });
    expect(within(island).getByText(WELCOME_BACK)).toBe(welcome);
    expect(within(island).getByText(HERO_FALLBACK_TITLE)).toBe(firstVisit);
  },
);
