/**
 * Keeps Stryker's mutant switches from adding a memo to a component's props, as
 * a Vite plugin to put before Solid's in a package's `stryker/vitest.config.ts`.
 *
 * Solid gives a conditional a memo when its test and a branch hold a call, and
 * Stryker's switch, `stryMutAct("1") ? mutant : (stryCov("1"), original)`, puts
 * a call in both. A prop that ships as a plain value then makes a memo on each
 * read, which Solid refuses inside `onSettled`. `instanceof` asks the same
 * helpers with no call in the markup.
 *
 * It does not give back a memo that Stryker takes away: `{n() > 3 && <Foo />}`
 * ships with one, and has none once the `&&` sits inside a switch.
 */
export function solidMutants() {
  return {
    name: "solid-mutants",
    enforce: "pre" as const,
    transform(code: string, id: string): { code: string; map: null } | undefined {
      const suffix = /\.tsx(?:\?|$)/.test(id) && /\bfunction stryMutAct_(\w+)/.exec(code)?.[1];
      if (!suffix) return undefined;
      const helpers =
        `const stryActive = { [Symbol.hasInstance]: (id) => stryMutAct_${suffix}(id) }, ` +
        `stryCovered = { [Symbol.hasInstance]: (ids) => stryCov_${suffix}(...ids) }; `;
      const switches = new RegExp(
        String.raw`\b(stryMutAct|stryCov)_${suffix}\(("\d+"(?:, "\d+")*)\)`,
        "g",
      );
      return {
        code:
          helpers +
          code.replace(switches, (_, helper: string, ids: string) =>
            helper === "stryCov"
              ? `([${ids}] instanceof stryCovered)`
              : `(${ids} instanceof stryActive)`,
          ),
        map: null,
      };
    },
  };
}
