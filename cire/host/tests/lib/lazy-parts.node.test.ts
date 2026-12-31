import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { expect, it } from "vitest";

const SRC = fileURLToPath(new URL("../../src/", import.meta.url));

const DRAW_THEIR_OWN_FAILURE = {
  "components/SettingsPanel.tsx": 1,
  "components/setup/setup-host.tsx": 1,
};

const FROM_SOLID = /\b(?:import|export)\s+([^;"']*?)\s*\bfrom\s*["']solid-js["']/g;

function lazyCalls(code: string): number | undefined {
  const taken = [...code.matchAll(FROM_SOLID)].map(([, what]) => what!).join(",");
  const names = [
    ...[...taken.matchAll(/\*\s+as\s+(\w+)/g)].map(([, all]) => `${all}\\s*\\.\\s*lazy`),
    ...[...taken.matchAll(/\blazy\b(?:\s+as\s+(\w+))?/g)].map(([, alias]) => alias ?? "lazy"),
  ];
  if (names.length === 0) return undefined;
  const call = new RegExp(`\\b(?:${names.join("|")})\\s*(?:<[^()]*>\\s*)?\\(`, "g");
  return [...code.matchAll(call)].length;
}

it("finds lazy however it is imported and called", () => {
  const found = {
    'import { lazy, Show } from "solid-js";\nconst A =\n  lazy(() => a);': 1,
    'import {\n  lazy,\n} from "solid-js";\nconst A = lazy<Props>(a), B = { b: lazy(b) };': 2,
    'import { lazy as later } from "solid-js";\nconst A = later(a);': 1,
    'import * as Solid from "solid-js";\nconst A = Solid.lazy(a);': 1,
    'export { lazy } from "solid-js";': 0,
    'import { Show } from "solid-js";\nconst lazy = (a) => a;\nlazy(1);': undefined,
  };
  expect(
    Object.fromEntries(Object.keys(found).map((code) => [code, lazyCalls(code)])),
  ).toStrictEqual(found);
});

it("loads every part of the portal through lazyPart or lazyDialog, so a failed load always says so", () => {
  const files = readdirSync(SRC, { recursive: true, encoding: "utf8" }).filter((file) =>
    /\.tsx?$/.test(file),
  );
  const bare = files.flatMap((file) => {
    const calls = lazyCalls(readFileSync(join(SRC, file), "utf8"));
    return calls === undefined ? [] : [[file, calls]];
  });
  expect(files.length).toBeGreaterThan(100);
  expect(Object.fromEntries(bare)).toEqual(DRAW_THEIR_OWN_FAILURE);
});
