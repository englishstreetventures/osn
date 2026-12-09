/** Where the fill ends, as a percentage. Clamped, and safe for a zero maximum. */
export function meterPct(value: number, max: number): number {
  if (!Number.isFinite(value) || !Number.isFinite(max) || max <= 0) return 0;
  return Math.min(100, Math.max(0, (value / max) * 100));
}

export type MeterTone = "accent" | "over";

const TONE = {
  accent: "base:bg-ui-accent",
  over: "base:bg-ui-danger/80",
} satisfies Readonly<Record<MeterTone, string>>;

export interface MeterProps {
  value: number;
  max: number;
  tone?: MeterTone;
  /**
   * What the bar is measuring. Required, and read in place of the bare number:
   * a `progressbar` with no name announces as "42 percent" of nothing.
   */
  label: string;
  class?: string;
}

export function Meter(props: MeterProps) {
  const pct = () => meterPct(props.value, props.max);
  // oxlint-disable jsx-a11y/prefer-tag-over-role -- `<progress>` is the tag the
  return (
    <div
      class={`base:bg-ui-surface-sunk base:h-1.5 base:w-full base:overflow-hidden base:rounded-ui-pill${props.class ? ` ${props.class}` : ""}`}
      role="progressbar"
      aria-valuenow={Math.round(pct())}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-label={props.label}
    >
      <div
        class={`base:h-full base:w-full base:origin-left base:transition-transform ${TONE[props.tone ?? "accent"]}`}
        style={{ transform: `scaleX(${pct() / 100})` }}
      />
    </div>
  );
  // oxlint-enable jsx-a11y/prefer-tag-over-role
}
