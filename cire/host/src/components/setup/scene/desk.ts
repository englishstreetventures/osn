import { type Accessor, createMemo, createSignal, untrack } from "solid-js";

import { theme } from "../../../lib/preferences";
import { type Tier, tierOf } from "../../../lib/tiers";
import { monthOf } from "../../../lib/wedding-month";
import { splitTitle } from "../setup-flow";
import { SETUP_PAGES, type SetupPage } from "../setup-pages";
import type { SetupSession } from "../setup-session";
import { type Year, yearOf } from "./calendar";
import { createThisMonth } from "./clock";
import { indexOf } from "./months";
import type { Opening } from "./opening";
import { type Light, lightsOf, lightVars } from "./seasons";

/** What the envelope is doing: closing while the last save is out, and pressed once the seal is down. */
export type Beat = "idle" | "closing" | "pressed";

/** The light on the desk, and the custom properties that paint it. */
export interface Lit extends Light {
  /** One light from another: its year, its month and the theme. */
  key: string;
  vars: ReturnType<typeof lightVars>;
}

/** Everything the desk is drawn from: what is saved, and over it what is on the page now. */
export interface Desk {
  page: Accessor<SetupPage>;
  /** Whether the page that shows is `page` or a later one. */
  isAt: (page: SetupPage) => boolean;
  names: Accessor<{ first: string; second: string }>;
  country: Accessor<string | null>;
  month: Accessor<string | null>;
  /** The month it is now. */
  now: Accessor<string>;
  guests: Accessor<number>;
  tier: Accessor<Tier>;
  year: Accessor<Year>;
  /** Null until there is a month, or a country whose month it is now. */
  light: Accessor<Lit | null>;
  opening: Accessor<Opening>;
  /** Whether the page has only just changed, when more than one thing is about to move. */
  hasJustCome: () => boolean;
  beat: Accessor<Beat>;
  setBeat: (beat: Beat) => void;
}

const JUST_COME_MS = 120;

/** The desk's state, read from setup's own. The month pointed at lights it before the one chosen. */
export function createDesk(session: SetupSession, opening: Accessor<Opening>): Desk {
  const now = createThisMonth();
  const [beat, setBeat] = createSignal<Beat>("idle");
  const page = createMemo(() => session.visit().page);
  const isAt = (at: SetupPage) => SETUP_PAGES.indexOf(page()) >= SETUP_PAGES.indexOf(at);
  const cameAt = createMemo(() => {
    session.visit();
    return performance.now();
  });

  const names = createMemo(() => {
    const typed = session.live().names;
    if (typed) {
      return typed.whole === null
        ? { first: typed.first.trim(), second: typed.second.trim() }
        : { first: typed.whole.trim(), second: "" };
    }
    const title = session.wedding()?.displayName ?? "";
    const [first, second] = splitTitle(title) ?? [title, ""];
    return { first, second };
  });
  const country = createMemo(() => {
    const { country: chosen } = session.live();
    return chosen === undefined ? (session.profile()?.country ?? null) : chosen;
  });
  const month = createMemo(() => {
    const { month: chosen } = session.live();
    if (chosen !== undefined) return chosen;
    const profile = session.profile();
    return profile && monthOf(profile);
  });
  const guests = createMemo(
    () => session.live().guests ?? session.profile()?.guestCountEstimate ?? 0,
  );
  const tier = createMemo(() => session.live().tier ?? tierOf(session.wedding() ?? {}));
  const year = createMemo(() => yearOf(country()));

  const litMonth = createMemo<number | null>(() => {
    if (!isAt("country")) return null;
    const pointed = session.live().pointedAt ?? null;
    if (pointed !== null) return pointed;
    const chosen = month();
    if (chosen !== null) return indexOf(chosen);
    return country() === null ? null : indexOf(now());
  });
  const light = createMemo<Lit | null>(
    () => {
      const at = litMonth();
      if (at === null) return null;
      const one = lightsOf(year())[at]!;
      return { ...one, key: `${year()}:${at}:${theme()}`, vars: lightVars(one, theme()) };
    },
    { equals: (one, other) => one?.key === other?.key },
  );

  return {
    page,
    isAt,
    names,
    country,
    month,
    now,
    guests,
    tier,
    year,
    light,
    opening,
    hasJustCome: () => performance.now() - untrack(cameAt) < JUST_COME_MS,
    beat,
    setBeat,
  };
}
