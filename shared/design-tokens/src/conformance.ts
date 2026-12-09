import { contrastOklch, type Oklch, oklchToRgb, parseColor, rgbToOklch } from "@shared/color";

import { colorFallback, contrastPairs, WCAG_TEXT, WCAG_UI } from "./index";

/** One scope of the cascade to evaluate — a theme, essentially. */
export interface ConformanceScope {
  /**
   * What to call this scope when a failure is reported. Use the thing a reader
   * would recognise: `"dark"`, `"light"`, `"light (system preference)"`.
   */
  name: string;
  /**
   * Selectors whose declarations make up this scope, **in cascade order** —
   * later entries win. A dark-default app with an explicit light override is
   * `[":root", ":root[data-theme=\"light\"]"]`; the bare `:root` supplies
   * everything light does not override.
   */
  selectors: readonly string[];
}

export interface ConformanceOptions {
  /** The stylesheet's contents. Read it with `readFileSync` at the call site — this module does no I/O, so it runs anywhere. */
  css: string;
  /** The themes to check. An app with one theme passes one scope. */
  scopes: readonly ConformanceScope[];
  /**
   * Tokens this app is not asserted about, each with the reason why.
   *
   * Two different situations, deliberately sharing one escape hatch:
   *
   * - **Not mapped.** The app has no colour that plays this role.
   * - **Mapped, but below the floor.** The app has one and it does not clear
   *   WCAG — usually a defect that predates the contract. `@musubi/social`'s
   *   input boundary is 1.30:1 against its own page; the contract did not
   *   introduce that, it revealed it.
   *
   * Both are waivers, and both cost the same thing to use: a reason, in prose,
   * which is printed in the failure output of any pair that referenced the
   * token. "We never got round to it" therefore reads as exactly that in CI,
   * and a waiver carrying a tracker reference stays attached to the thing it
   * excuses rather than living in a comment someone deletes.
   *
   * What a waiver does NOT do is change what components render. A waived
   * `--ui-hairline-strong` still needs mapping, or every shared component
   * that draws a control boundary falls back to this package's neutral grey.
   */
  waived?: Readonly<Record<string, string>>;
  /**
   * The pairs to measure, in place of the contract's own
   * ({@link contrastPairs}). For a pair an app adds on top of the contract —
   * a fill drawn as ink where the app uses it so, say — measured on the
   * grounds where the app draws it.
   */
  pairs?: readonly { fg: string; bg: string; min: number }[];
}

export interface ConformanceFailure {
  scope: string;
  fg: string;
  bg: string;
  /** `null` when the pair could not be measured at all — see {@link ConformanceFailure.reason}. */
  ratio: number | null;
  required: number;
  reason: string;
}

type Declarations = Map<string, string>;

function collect(css: string, selectors: readonly string[]): Declarations {
  const out: Declarations = new Map();

  for (const selector of selectors) {
    let from = 0;
    let found = false;

    for (;;) {
      const at = css.indexOf(selector, from);
      if (at === -1) break;

      const open = css.indexOf("{", at + selector.length);
      if (open === -1) break;

      const between = css.slice(at + selector.length, open).trim();
      if (between !== "" && between !== ",") {
        from = at + selector.length;
        continue;
      }

      let depth = 0;
      let end = -1;
      for (let i = open; i < css.length; i++) {
        if (css[i] === "{") depth++;
        else if (css[i] === "}" && --depth === 0) {
          end = i;
          break;
        }
      }
      if (end === -1) throw new Error(`unbalanced braces after \`${selector}\``);

      for (const [, name, value] of css
        .slice(open + 1, end)
        .matchAll(/(--[\w-]+)\s*:\s*([^;}]+)[;}]?/g)) {
        out.set(name, value.trim());
      }

      found = true;
      from = end;
    }

    if (!found) throw new Error(`no block matches selector \`${selector}\``);
  }

  return out;
}

const VAR = /^var\(\s*(--[\w-]+)\s*(?:,\s*([\s\S]+))?\)$/;

function resolve(value: string, decls: Declarations, seen: Set<string> = new Set()): string | null {
  const trimmed = value.trim();
  const match = VAR.exec(trimmed);
  if (!match) return trimmed;

  const [, name, fallback] = match;
  if (seen.has(name)) return null;
  seen.add(name);

  const next = decls.get(name);
  if (next !== undefined) return resolve(next, decls, seen);
  return fallback === undefined ? null : resolve(fallback, decls, seen);
}

function over(fg: Oklch, bg: Oklch): Oklch {
  const f = oklchToRgb(fg);
  const b = oklchToRgb(bg);
  const a = fg.a ?? 1;
  return rgbToOklch({
    r: a * f.r + (1 - a) * b.r,
    g: a * f.g + (1 - a) * b.g,
    b: a * f.b + (1 - a) * b.b,
  });
}

/**
 * Measure every contrast pair the contract defines, in every scope, and return
 * what failed.
 *
 * Returns rather than throws so a caller can assert on the whole list at once:
 * one failing test naming six bad pairs is a fix, six failing tests naming one
 * each is an afternoon.
 */
export function checkContractConformance(options: ConformanceOptions): ConformanceFailure[] {
  const { css, scopes, waived = {}, pairs = contrastPairs() } = options;
  const failures: ConformanceFailure[] = [];

  for (const scope of scopes) {
    const decls = collect(css, scope.selectors);

    const drawnAs = (token: string): string =>
      decls.has(token) ? token : (colorFallback(token) ?? token);

    for (const { fg, bg, min } of pairs) {
      const skip = waived[fg] ?? waived[bg] ?? waived[drawnAs(fg)] ?? waived[drawnAs(bg)];
      if (skip !== undefined) continue;

      const fgRaw = decls.get(drawnAs(fg));
      const bgRaw = decls.get(drawnAs(bg));

      for (const [token, raw] of [
        [fg, fgRaw],
        [bg, bgRaw],
      ] as const) {
        if (raw === undefined) {
          failures.push({
            scope: scope.name,
            fg,
            bg,
            ratio: null,
            required: min,
            reason: `\`${token}\` is not mapped in this scope. Map it, or declare it in \`waived\` with a reason.`,
          });
        }
      }
      if (fgRaw === undefined || bgRaw === undefined) continue;

      const fgResolved = resolve(fgRaw, decls);
      const bgResolved = resolve(bgRaw, decls);
      if (fgResolved === null || bgResolved === null) {
        failures.push({
          scope: scope.name,
          fg,
          bg,
          ratio: null,
          required: min,
          reason: `a \`var()\` chain from \`${fgResolved === null ? fg : bg}\` does not terminate in a colour — either it is cyclic, or it points at a token this scope never declares.`,
        });
        continue;
      }

      const fgColor = parseColor(fgResolved);
      const bgColor = parseColor(bgResolved);
      if (!fgColor || !bgColor) {
        failures.push({
          scope: scope.name,
          fg,
          bg,
          ratio: null,
          required: min,
          reason: `unparseable colour: \`${!fgColor ? `${fg} → ${fgResolved}` : `${bg} → ${bgResolved}`}\``,
        });
        continue;
      }

      if ((bgColor.a ?? 1) < 1) {
        failures.push({
          scope: scope.name,
          fg,
          bg,
          ratio: null,
          required: min,
          reason: `\`${bg}\` is translucent. A ground must be opaque: what sits behind it is not knowable from the stylesheet.`,
        });
        continue;
      }

      const composited = (fgColor.a ?? 1) < 1 ? over(fgColor, bgColor) : fgColor;
      const ratio = contrastOklch(composited, bgColor);

      if (ratio < min) {
        failures.push({
          scope: scope.name,
          fg,
          bg,
          ratio,
          required: min,
          reason:
            (fgColor.a ?? 1) < 1
              ? `${ratio.toFixed(2)}:1 after compositing over \`${bg}\`, needs ${min}:1`
              : `${ratio.toFixed(2)}:1, needs ${min}:1`,
        });
      }
    }
  }

  return failures;
}

/**
 * {@link checkContractConformance}, as an assertion.
 *
 * The thrown message lists every failure with its scope, its measured ratio and
 * what it needed, because the alternative — a bare "expected true to be false"
 * — sends the reader back to the stylesheet with no idea which of forty pairs
 * moved.
 */
export function assertContractConformance(options: ConformanceOptions): void {
  const failures = checkContractConformance(options);
  if (failures.length === 0) return;

  const lines = failures.map((f) => `  [${f.scope}] ${f.fg} on ${f.bg} — ${f.reason}`);
  throw new Error(
    `${failures.length} contract conformance failure(s):\n${lines.join("\n")}\n\n` +
      `Floors: body text ${WCAG_TEXT}:1, large text and non-text UI ${WCAG_UI}:1.`,
  );
}
