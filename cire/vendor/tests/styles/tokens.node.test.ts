import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { contrastOklch, cssBlockBody, cssRamp, type Oklch } from "@cire/theme";
import { CONTRACT_SCALAR_TOKENS } from "@shared/design-tokens";
import { checkContractConformance } from "@shared/design-tokens/conformance";
import { describe, expect, it } from "vitest";

const CSS = readFileSync(
  fileURLToPath(new URL("../../src/styles/global.css", import.meta.url)),
  "utf8",
);

const SCOPES = [
  { name: "dark", selectors: [":root"] },
  { name: "light", selectors: [":root", ':root[data-theme="light"]'] },
] as const;

describe("design-token contract", () => {
  it("maps every role without breaking contrast, in both themes", () => {
    const failures = checkContractConformance({ css: CSS, scopes: SCOPES });
    expect(failures.map((f) => `[${f.scope}] ${f.fg} on ${f.bg} — ${f.reason}`)).toEqual([]);
  });

  it("imports the contract stylesheet, or none of the above is loaded at all", () => {
    expect(CSS).toMatch(/@import\s+["']@shared\/design-tokens\/tokens\.css["']/);
  });

  it("sends the accent to gold, not to the brand green", () => {
    expect(CSS).toMatch(/--ui-accent:\s*var\(--gold\)/);
    expect(CSS).not.toMatch(/--ui-accent:\s*var\(--brand\)/);
  });

  it("maps the contract through aliases, so `data-theme` carries it", () => {
    const mapping = CSS.slice(CSS.indexOf("--ui-ground:"), CSS.indexOf("--ui-radius-hair:"));
    expect([...mapping.matchAll(/(--ui-[\w-]+):\s*(oklch|#)/gi)].map((m) => m[1])).toEqual([]);
  });

  it("maps all seven type steps rather than leaving gaps for the fallback", () => {
    for (const step of ["xs", "sm", "base", "md", "lg", "xl", "2xl"]) {
      expect(CSS).toMatch(new RegExp(`--ui-text-${step}:`));
    }
  });
});

function ramp(selector: string): Map<string, Oklch> {
  return cssRamp(CSS, selector);
}

const DARK = ramp(":root {\n  color-scheme: dark;");
const LIGHT = ramp(':root[data-theme="light"]');
const LIGHT_SYSTEM = ramp(":root:not([data-theme])");

function ratio(tokens: Map<string, Oklch>, fg: string, bg: string): number {
  const f = tokens.get(fg);
  const b = tokens.get(bg);
  if (!f) throw new Error(`missing token --${fg}`);
  if (!b) throw new Error(`missing token --${bg}`);
  if (f.a < 1) throw new Error(`--${fg} is translucent; measure it through the contract harness`);
  return contrastOklch(f, b);
}

describe.each([
  ["dark", DARK],
  ["light", LIGHT],
] as const)("%s ramp — the brand family", (_name, tokens) => {
  it.each([
    ["brand-ink", "bg"],
    ["brand-ink", "surface"],
    ["on-brand", "brand"],
  ] as const)("--%s on --%s clears 4.5:1", (fg, bg) => {
    expect(ratio(tokens, fg, bg)).toBeGreaterThanOrEqual(4.5);
  });

  it("--on-brand on the hover fill --brand-hi clears 3:1", () => {
    expect(ratio(tokens, "on-brand", "brand-hi")).toBeGreaterThanOrEqual(3);
  });
});

describe.each([
  ["dark", DARK],
  ["light", LIGHT],
] as const)("%s ramp — the warning mark", (_name, tokens) => {
  it("--warn-mark on --surface-raised clears 3:1", () => {
    expect(ratio(tokens, "warn-mark", "surface-raised")).toBeGreaterThanOrEqual(3);
  });

  it("--warn-mark-ink on --warn-mark clears 4.5:1", () => {
    expect(ratio(tokens, "warn-mark-ink", "warn-mark")).toBeGreaterThanOrEqual(4.5);
  });
});

describe("ramp shape", () => {
  it("declares the same tokens in both ramps", () => {
    expect(new Set(LIGHT.keys())).toEqual(new Set(DARK.keys()));
  });

  it("keeps the system-preference light block identical to the explicit one", () => {
    expect([...LIGHT_SYSTEM].map(([k, v]) => [k, v])).toEqual([...LIGHT].map(([k, v]) => [k, v]));
  });

  it("emits the aliases whether or not a utility uses them", () => {
    expect(CSS).toContain("@theme static {");
  });

  it("keeps the ramps value-for-value identical to the host portal's", () => {
    const HOST = readFileSync(
      fileURLToPath(new URL("../../../host/src/styles/global.css", import.meta.url)),
      "utf8",
    );
    for (const [selector, mine] of [
      [":root {\n  color-scheme: dark;", DARK],
      [':root[data-theme="light"]', LIGHT],
    ] as const) {
      const theirs = cssRamp(HOST, selector);
      expect(new Set(theirs.keys()), `${selector} token set`).toEqual(new Set(mine.keys()));
      for (const [name, value] of mine) {
        expect(value, `--${name} in ${selector}`).toEqual(theirs.get(name));
      }
    }
  });

  it("keeps the shadow tokens identical to the host portal's, and the two light blocks alike", () => {
    const HOST = readSheet("host");
    const shadows = (css: string, selector: string) =>
      Object.fromEntries(
        [
          ...cssBlockBody(css, selector)
            .replace(/\/\*[\s\S]*?\*\//g, "")
            .matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g),
        ]
          .map(([, name, value]) => [name!, value!.replace(/\s+/g, " ").trim()] as const)
          .filter(([, value]) => !value.startsWith("oklch(")),
      );
    const dark = shadows(CSS, ":root {\n  color-scheme: dark;");
    const light = shadows(CSS, ':root[data-theme="light"]');
    expect(Object.keys(dark)).toEqual([
      "--inner-lip",
      "--elev-1",
      "--glass-ring",
      "--elev-2",
      "--floor-flag",
    ]);
    expect(shadows(HOST, ":root {\n  color-scheme: dark;")).toEqual(dark);
    expect(shadows(HOST, ':root[data-theme="light"]')).toEqual(light);
    expect(shadows(CSS, ":root:not([data-theme])")).toEqual(light);
    expect(shadows(HOST, ":root:not([data-theme])")).toEqual(light);
  });

  it("gives every ramp a whole set of grounds and ink", () => {
    for (const key of [
      "bg",
      "bg-deep",
      "surface",
      "surface-raised",
      "surface-sunk",
      "text",
      "brand",
      "focus",
    ]) {
      expect(DARK.has(key)).toBe(true);
    }
  });
});

describe("one shape and one pace across cire", () => {
  const SURFACES = {
    host: readSheet("host"),
    vendor: CSS,
    invites: readSheet("invites") + readCire("invites/src/styles/page.css"),
    landing: readSheet("landing"),
  } as const;

  const ROLE_PX: Record<string, number | "not declared"> = {
    "--ui-radius-hair": 2,
    "--ui-radius-sm": 6,
    "--ui-radius-md": 10,
    "--ui-radius-lg": 16,
    "--ui-radius-pill": 999,
    "--ui-radius-control": 999,
    "--ui-radius-field": 14,
    "--ui-radius-menu-row": "not declared",
  };

  const ROLES = CONTRACT_SCALAR_TOKENS.radius.filter((name) => name !== "--ui-radius-sheet");

  const SCALE_PX = {
    "--radius-hair": 2,
    "--radius-sm": 6,
    "--radius-md": 10,
    "--radius-pill": 999,
  };

  function shape(css: string) {
    const decls = declarations(css);
    const scope = cascade(decls);
    return {
      roles: Object.fromEntries(ROLES.map((role) => [role, cornerPx(scope, role)])),
      scale: Object.fromEntries(
        decls
          .filter((d) => isTopLevel(d, "@theme") && d.name.startsWith("--radius-"))
          .map((d) => [d.name, cornerPx(scope, d.name)]),
      ),
      toast: /@import\s+["']@shared\/toast\/toast\.css["']/.test(css)
        ? cornerPx(scope, "--toast-radius")
        : "no toast",
    };
  }

  it("every cire surface carries one radius scale", () => {
    const one = {
      roles: Object.fromEntries(ROLES.map((role) => [role, ROLE_PX[role]])),
      scale: SCALE_PX,
      toast: 10,
    };
    expect(mapSurfaces(shape)).toEqual({
      host: one,
      vendor: one,
      invites: one,
      landing: { ...one, toast: "no toast" },
    });
  });

  it("every cire surface carries one motion ladder", () => {
    const ladders = mapSurfaces((css) => ladder(declarations(css)));
    expect(Object.values(ladders.host).map((lines) => lines.length)).toEqual([5, 4, 2, 3, 4]);
    expect(ladders.host.easing).toContain("--default-transition-timing-function: var(--ease-out)");
    const noSpring = { ...ladders.host, spring: [] };
    expect(ladders).toEqual({
      host: ladders.host,
      vendor: { ...ladders.host, modal: [] },
      invites: noSpring,
      landing: noSpring,
    });
  });

  it("every cire surface maps the contract's arriving curve onto --ease-out, and no exit", () => {
    const curves = (css: string) =>
      declarations(css)
        .filter((d) => d.name.startsWith("--ui-ease-"))
        .map((d) => `${d.path.join(" ")} { ${d.name}: ${d.value} }`);
    const one = [":root { --ui-ease-out: var(--ease-out) }"];
    expect({
      ...mapSurfaces(curves),
      ui: curves(readCire("ui/tests/test-support/tailwind.css")),
    }).toEqual({ host: one, vendor: one, invites: one, landing: one, ui: one });
  });

  it("every cire surface maps the scrim onto its deep ground at 72%, once, at the root", () => {
    const scrims = (css: string) =>
      declarations(css)
        .filter((d) => d.name === "--ui-scrim")
        .map((d) => `${d.path.join(" ")} { ${d.name}: ${d.value} }`);
    const one = [
      ":root { --ui-scrim: color-mix(in srgb, var(--ui-ground-deep) 72%, transparent) }",
    ];
    expect(mapSurfaces(scrims)).toEqual({ host: one, vendor: one, invites: one, landing: one });
  });

  it("@cire/ui's test stylesheet carries the host's desk ladder and easings", () => {
    const host = ladder(declarations(SURFACES.host));
    const expected = [
      ...host.touch.filter((line) => line.startsWith("--motion-scale:")),
      ...host.desk.map(atScaleOne),
      ...host.easing,
      ...host.spring.filter((line) => !line.includes("linear(")),
    ];
    const copy = declarations(readCire("ui/tests/test-support/tailwind.css"))
      .filter(
        (d) =>
          isTopLevel(d, ":root") &&
          /^--(motion-scale|dur-|ease-|default-transition-timing-function$)/.test(d.name),
      )
      .map((d) => `${d.name}: ${d.value.replace(/\s+/g, "")}`);
    expected.sort();
    copy.sort();
    expect(expected).toHaveLength(10);
    expect(copy).toEqual(expected);
  });

  it("@cire/ui's test stylesheet and the lab's Button story carry the host's brand ink and wash, both ramps", () => {
    const brand = (css: string, scope: string) => {
      const found = declarations(css)
        .filter(
          (d) =>
            d.path.length === 1 &&
            d.path[0] === scope &&
            (d.name === "--brand-ink" || d.name === "--brand-wash"),
        )
        .map((d) => `${d.name}: ${d.value.replace(/\s+/g, " ")}`);
      found.sort();
      return found;
    };
    const host = {
      dark: brand(SURFACES.host, ":root"),
      light: brand(SURFACES.host, ':root[data-theme="light"]'),
    };
    const copy = readCire("ui/tests/test-support/tailwind.css");
    expect(host.dark).toHaveLength(2);
    expect(host.light).toHaveLength(2);
    expect({ dark: brand(copy, ":root"), light: brand(copy, '[data-ramp="light"]') }).toEqual(host);

    const story = readFileSync(
      fileURLToPath(
        new URL("../../../../tools/lab/src/stories/cire-ui/button.story.tsx", import.meta.url),
      ),
      "utf8",
    );
    const storyRamp = (name: "dark" | "light") => {
      const body = new RegExp(`${name}: \\{([^}]*)\\}`).exec(story)?.[1] ?? "";
      const found = [...body.matchAll(/"(--brand-[\w-]+)": "([^"]+)"/g)].map(
        (m) => `${m[1]}: ${m[2]}`,
      );
      found.sort();
      return found;
    };
    expect({ dark: storyRamp("dark"), light: storyRamp("light") }).toEqual(host);
  });

  it("the lab's cire stories set only motion values the host declares", () => {
    const declared = new Map<string, string[]>();
    for (const d of declarations(SURFACES.host)) {
      declared.set(d.name, [
        ...(declared.get(d.name) ?? []),
        atScaleOne(d.value.replace(/\s+/g, "")),
      ]);
    }
    const stories = new URL("../../../../tools/lab/src/stories/cire-ui/", import.meta.url);
    const copies = readdirSync(stories)
      .filter((file) => /\.tsx?$/.test(file))
      .flatMap((file) =>
        [
          ...readFileSync(new URL(file, stories), "utf8").matchAll(
            /"(--(?:dur|ease)-[\w-]+)":\s*"([^"]+)"/g,
          ),
        ].map(([, name, value]) => ({ file, name: name!, value: value!.replace(/\s+/g, "") })),
      );
    expect(copies.filter((c) => c.name === "--ease-out").length).toBeGreaterThan(0);
    expect(declared.get("--dur-fast")).toEqual(["120ms", "90ms"]);
    const drifted = copies
      .filter((c) => !(declared.get(c.name) ?? []).includes(c.value))
      .map((c) => `${c.file}: ${c.name} ${c.value}`);
    expect(drifted).toEqual([]);
  });

  it("every cire surface defines transition-ui-colors once, with the same body", () => {
    const bodies = mapSurfaces((css) => utilityBodies(css, "transition-ui-colors"));
    expect(bodies.host).toEqual([
      "transition-property:color,background-color,border-color,text-decoration-color",
      "transition-timing-function:var(--tw-ease,var(--default-transition-timing-function))",
      "transition-duration:var(--tw-duration,var(--default-transition-duration))",
    ]);
    expect(bodies).toEqual({
      host: bodies.host,
      vendor: bodies.host,
      invites: bodies.host,
      landing: bodies.host,
    });
  });

  function uncheckedBox(css: string): string[] {
    const bare = css.replace(/\/\*[\s\S]*?\*\//g, "");
    return [...bare.matchAll(/([^{}]+)\{([^{}]*)\}/g)]
      .filter(([, selector]) => selector!.includes(":not(:checked"))
      .map(([, selector, body]) => `${selector!.trim()} { ${body!.trim()} }`.replace(/\s+/g, " "));
  }

  it("every cire surface draws an unchecked checkbox and radio alike", () => {
    const rules = mapSurfaces(uncheckedBox);
    expect(rules.host).toHaveLength(4);
    expect(rules).toEqual({
      host: rules.host,
      vendor: rules.host,
      invites: rules.host,
      landing: rules.host,
    });
  });

  function uncheckedBoxPreludes(css: string): string[][] {
    const text = css.replace(/\/\*[\s\S]*?\*\//g, "");
    const out: string[][] = [];
    const path: string[] = [];
    let start = 0;
    for (let i = 0; i < text.length; i++) {
      if (text[i] === "{") {
        const prelude = text.slice(start, i).trim();
        if (prelude.includes(":not(:checked")) out.push([...path]);
        path.push(prelude);
        start = i + 1;
      } else if (text[i] === "}" || text[i] === ";") {
        if (text[i] === "}") path.pop();
        start = i + 1;
      }
    }
    return out;
  }

  it("every cire surface keeps the unchecked-box rules in the base layer", () => {
    const layers = mapSurfaces(uncheckedBoxPreludes);
    const base = Array.from({ length: 4 }, () => ["@layer base"]);
    expect(layers).toEqual({ host: base, vendor: base, invites: base, landing: base });
  });

  function crossfadeRules(css: string): string[] {
    const text = css.replace(/\/\*[\s\S]*?\*\//g, "");
    const out: string[] = [];
    const open: { prelude: string; body: number }[] = [];
    let start = 0;
    for (let i = 0; i < text.length; i++) {
      if (text[i] === "{") {
        open.push({ prelude: text.slice(start, i).trim().replace(/\s+/g, " "), body: i + 1 });
        start = i + 1;
      } else if (text[i] === "}") {
        const rule = open.pop()!;
        if (rule.prelude.includes("::view-transition")) {
          const body = text.slice(rule.body, i).replace(/\s+/g, " ").trim();
          out.push([...open.map((o) => o.prelude), `${rule.prelude} { ${body} }`].join(" "));
        }
        start = i + 1;
      } else if (text[i] === ";") {
        start = i + 1;
      }
    }
    return out;
  }

  it("both portals, and no other site, time a theme change's cross-fade, only without reduced motion", () => {
    const rules = mapSurfaces(crossfadeRules);
    expect(rules.host).toHaveLength(1);
    expect(rules.host[0]).toMatch(/^@media \(prefers-reduced-motion: no-preference\) ::view-/);
    expect(rules.vendor).toEqual(rules.host);
    const root = (found: string[]) => found.filter((rule) => rule.includes("(root)"));
    expect(root(rules.invites)).toEqual([]);
    expect(root(rules.landing)).toEqual([]);
  });

  function mapSurfaces<R>(read: (css: string) => R): Record<keyof typeof SURFACES, R> {
    return {
      host: read(SURFACES.host),
      vendor: read(SURFACES.vendor),
      invites: read(SURFACES.invites),
      landing: read(SURFACES.landing),
    };
  }
});

function readSheet(app: "host" | "invites" | "landing"): string {
  return readCire(`${app}/src/styles/global.css`);
}

function readCire(path: string): string {
  return readFileSync(fileURLToPath(new URL(`../../../${path}`, import.meta.url)), "utf8");
}

function atScaleOne(text: string): string {
  return text.replace(/calc\((\d+ms)\*var\(--motion-scale\)\)/g, "$1");
}

function utilityBodies(css: string, name: string): string[] {
  const text = css.replace(/\/\*[\s\S]*?\*\//g, "");
  const re = new RegExp(`@utility ${name}\\s*\\{([^}]*)\\}`, "g");
  return [...text.matchAll(re)].flatMap((m) =>
    m[1]
      .split(";")
      .map((line) => line.replace(/\s+/g, ""))
      .filter((line) => line !== ""),
  );
}

interface Declaration {
  path: string[];
  name: string;
  value: string;
}

function declarations(css: string): Declaration[] {
  const text = css.replace(/\/\*[\s\S]*?\*\//g, "");
  const out: Declaration[] = [];
  const path: string[] = [];
  let start = 0;
  const record = (chunk: string) => {
    const m = /^\s*(--[\w-]+)\s*:([\s\S]*)$/.exec(chunk);
    if (m) out.push({ path: [...path], name: m[1], value: m[2].trim() });
  };
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === "{") {
      path.push(text.slice(start, i).trim());
      start = i + 1;
    } else if (ch === "}") {
      record(text.slice(start, i));
      path.pop();
      start = i + 1;
    } else if (ch === ";") {
      record(text.slice(start, i));
      start = i + 1;
    }
  }
  return out;
}

function isTopLevel(d: Declaration, block: ":root" | "@theme"): boolean {
  if (d.path.length !== 1) return false;
  return block === ":root" ? d.path[0] === ":root" : d.path[0].startsWith("@theme");
}

function cascade(decls: Declaration[]): Map<string, string> {
  return new Map(
    [
      ...decls.filter((d) => isTopLevel(d, "@theme")),
      ...decls.filter((d) => isTopLevel(d, ":root")),
    ].map((d) => [d.name, d.value]),
  );
}

function resolveVars(value: string, scope: Map<string, string>, seen: string[] = []): string {
  const at = value.indexOf("var(");
  if (at === -1) return value;
  let depth = 0;
  let end = -1;
  for (let i = at + 3; i < value.length; i++) {
    if (value[i] === "(") depth++;
    else if (value[i] === ")" && --depth === 0) {
      end = i;
      break;
    }
  }
  if (end === -1) throw new Error(`unbalanced var() in \`${value}\``);
  const inner = value.slice(at + 4, end);
  const comma = inner.indexOf(",");
  const name = (comma === -1 ? inner : inner.slice(0, comma)).trim();
  if (seen.includes(name)) throw new Error(`var() cycle through ${name}`);
  const own = scope.get(name);
  const fallback = comma === -1 ? undefined : inner.slice(comma + 1).trim();
  let replacement: string;
  if (own !== undefined) replacement = resolveVars(own, scope, [...seen, name]);
  else if (fallback !== undefined) replacement = resolveVars(fallback, scope, seen);
  else throw new Error(`${name} is not declared`);
  return resolveVars(value.slice(0, at) + replacement + value.slice(end + 1), scope, seen);
}

function cornerPx(scope: Map<string, string>, name: string): number | string {
  const value = scope.get(name);
  if (value === undefined) return "not declared";
  const length = resolveVars(value, scope, [name]);
  const m = /^(\d*\.?\d+)(px|rem)$/.exec(length);
  if (!m) return `not a length: ${length}`;
  return Number(m[1]) * (m[2] === "rem" ? 16 : 1);
}

function ladder(decls: Declaration[]) {
  const lines = (where: (d: Declaration) => boolean, name: RegExp) => {
    const out = decls
      .filter((d) => where(d) && name.test(d.name))
      .map((d) => `${d.name}: ${d.value.replace(/\s+/g, "")}`);
    out.sort();
    return out;
  };
  const nested = (d: Declaration, outer: string) =>
    d.path.length === 2 && d.path[0] === outer && d.path[1] === ":root";
  return {
    touch: lines((d) => isTopLevel(d, ":root"), /^--(motion-scale|dur-|ui-modal-)/),
    desk: lines((d) => nested(d, "@media (pointer: fine)"), /^--dur-/),
    modal: lines((d) => nested(d, "@media (pointer: fine)"), /^--ui-modal-/),
    easing: lines(
      (d) => isTopLevel(d, "@theme"),
      /^--(ease-(out|in-out)|default-transition-timing-function)$/,
    ),
    spring: [
      ...lines((d) => isTopLevel(d, "@theme"), /^--ease-(spring|glide)$/),
      ...lines(
        (d) => nested(d, "@supports (animation-timing-function: linear(0, 1))"),
        /^--ease-(spring|glide)$/,
      ),
    ],
  };
}
