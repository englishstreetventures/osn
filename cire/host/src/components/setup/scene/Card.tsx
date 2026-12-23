import { createMemo, createSignal, For, onSettled, Show } from "solid-js";

import { formatMonth } from "../../../lib/wedding-month";
import type { Desk } from "./desk";
import { timeToGo } from "./months";
import { widthOf } from "./type-width";

const TYPE = "400 40px 'Cormorant Garamond'";
const segments = new Intl.Segmenter("en", { granularity: "grapheme" });
const graphemes = (words: string) => Array.from(segments.segment(words), (s) => s.segment);
/** A name's first letter, as it is set large. */
export const initial = (name: string) => graphemes(name.trim())[0]?.toLocaleUpperCase() ?? "";
const JOINED =
  /[\p{Script=Arabic}\p{Script=Syriac}\p{Script=Devanagari}\p{Script=Bengali}\p{Script=Gujarati}\p{Script=Gurmukhi}\p{Script=Tamil}\p{Script=Telugu}\p{Script=Kannada}\p{Script=Malayalam}\p{Script=Sinhala}\p{Script=Khmer}\p{Script=Myanmar}\p{Script=Thai}\p{Script=Mongolian}]/u;

const ROOM = 82;
function setNames(first: string, second: string): { size: number; lines: "one" | "each" | "wrap" } {
  const whole = second ? `${first} & ${second}` : first;
  const one = Math.min(16, ROOM / Math.max(widthOf(whole, 400), 0.1));
  if (one >= 10.5 || !second)
    return one >= 6.4
      ? { size: one, lines: "one" }
      : { size: Math.max(5, Math.min(7.4, one * 1.8)), lines: "wrap" };
  const each = Math.min(12, ROOM / Math.max(widthOf(first, 400), widthOf(`& ${second}`, 400)));
  return each >= 6
    ? { size: each, lines: "each" }
    : { size: Math.max(4.7, Math.min(6, each * 1.75)), lines: "wrap" };
}

/** Both first letters, once there are two names. */
export function initialsOf({
  first,
  second,
}: {
  first: string;
  second: string;
}): [string, string] | null {
  return first && second ? [initial(first), initial(second)] : null;
}

function Ink(props: { words: string }) {
  const whole = () => JOINED.test(props.words);
  return (
    <span dir="auto" class="sc-name">
      <Show when={!whole()} fallback={<span>{props.words}</span>}>
        <For each={graphemes(props.words).map((g, i) => `${i}\u0000${g}`)}>
          {(key) => {
            const letter = typeof key === "string" ? key.slice(key.indexOf("\u0000") + 1) : "";
            return (
              <span class="sc-letter" data-wet={letter}>
                {letter}
              </span>
            );
          }}
        </For>
      </Show>
    </span>
  );
}

/** The invitation: the names in ink as they are typed, and the month once it has been asked. */
export default function Card(props: { desk: Desk }) {
  const names = () => props.desk.names();
  const initials = createMemo(() => initialsOf(names()));
  const [hasType, setHasType] = createSignal(false);
  onSettled(() => {
    const ready = () => void setHasType(true);
    void (document.fonts?.load(TYPE) ?? Promise.resolve()).then(ready, ready);
  });
  const isInked = () => hasType() && props.desk.opening() !== "dark";
  const set = createMemo(() => {
    hasType();
    return setNames(names().first, names().second);
  });
  const answered = () => props.desk.isAt("month");
  return (
    <div class="sc-card">
      <div class="sc-cast" />
      <div class="sc-paper sc-cotton">
        <div class="sc-mono" data-on={initials() ? "" : undefined}>
          <span>{initials()?.[0] ?? ""}</span>
          <i />
          <span>{initials()?.[1] ?? ""}</span>
        </div>
        <div class="sc-names" data-lines={set().lines} style={{ "--size": set().size.toFixed(2) }}>
          <Show when={isInked()}>
            <Ink words={names().first} />
            <Show when={names().second}>
              <span class="sc-second">
                <span class="sc-and"> & </span>
                <Ink words={names().second} />
              </span>
            </Show>
          </Show>
        </div>
        <div class="sc-when" data-on={answered() ? "" : undefined}>
          <Show when={answered() ? (props.desk.month() ?? "open") : null} keyed>
            {(month) => (
              <div class="sc-when-in">
                <p class="sc-month">{month === "open" ? "Date to follow" : formatMonth(month)}</p>
                <p class="sc-count">
                  {month === "open" ? "" : (timeToGo(month, props.desk.now()) ?? "")}
                </p>
              </div>
            )}
          </Show>
        </div>
      </div>
    </div>
  );
}
