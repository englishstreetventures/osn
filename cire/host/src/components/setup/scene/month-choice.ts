import { type Accessor, createEffect, createMemo, createSignal, untrack } from "solid-js";

import { formatMonth } from "../../../lib/wedding-month";
import { firstYear } from "./months";

const YEARS_AHEAD = 10;

/** One month, and the year its tiles are shown for. */
export interface MonthChoice {
  /** `YYYY-MM`, or null for not decided. */
  value: Accessor<string | null>;
  choose: (month: string | null) => void;
  year: Accessor<string>;
  years: Accessor<string[]>;
  /** Shows another year, and takes the month chosen along. */
  setYear: (year: string) => void;
  /** Whether a month can be chosen: one that has passed only when it is the saved one. */
  isOffered: (month: string) => boolean;
  /** A month let go because it has passed, until another is chosen. */
  dropped: Accessor<string | null>;
}

/** What a month's choice starts from, and what it is told. */
export interface MonthChoiceOptions {
  start: string | null;
  /** The month saved so far. It stays on offer after it has passed. */
  saved: string | null;
  /** The month it is now. */
  now: Accessor<string>;
  /** Whether the month chosen has just been refused, and stays until it is changed. */
  isRefused: Accessor<boolean>;
  onChange: (month: string | null) => void;
}

/** Holds the month a couple choose. One that passes while it is only chosen is let go. */
export function createMonthChoice(options: MonthChoiceOptions): MonthChoice {
  const { saved, now, isRefused } = options;
  const [value, setValue] = createSignal(options.start);
  const [dropped, setDropped] = createSignal<string | null>(null);
  const [year, setYear] = createSignal(options.start?.slice(0, 4) ?? firstYear(untrack(now)));

  const isOffered = (month: string) => month >= now() || month === saved;
  const set = (month: string | null, gone: string | null = null) => {
    setValue(month);
    setDropped(gone);
    options.onChange(month);
  };

  createEffect(
    () => {
      const month = value();
      return month !== null && !isOffered(month) && !isRefused() ? month : null;
    },
    (gone) => {
      if (gone !== null) set(null, gone);
    },
  );

  const years = createMemo(() => {
    const first = Number(now().slice(0, 4));
    const ahead = Array.from({ length: YEARS_AHEAD + 1 }, (_, i) => String(first + i));
    const held = [saved, options.start].flatMap((month) => (month ? [month.slice(0, 4)] : []));
    return [...new Set([...ahead, ...held])].toSorted();
  });

  return {
    value,
    choose: (month) => {
      if (month === null || isOffered(month)) set(month);
    },
    year,
    years,
    setYear: (next) => {
      setYear(next);
      const month = value();
      if (month === null) return;
      const moved = `${next}-${month.slice(5, 7)}`;
      if (isOffered(moved)) set(moved);
      else set(null, moved);
    },
    isOffered,
    dropped,
  };
}

/** Said once a month has been let go. */
export const passedWords = (month: string): string =>
  `${formatMonth(month)} has passed, so no month is chosen now.`;
