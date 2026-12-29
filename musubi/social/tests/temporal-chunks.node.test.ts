import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";

import { describe, expect, it } from "vitest";

const SRC = join(import.meta.dirname, "../src");
const AUTH_UI = join(import.meta.dirname, "../../../osn/auth-ui/src");
const CLIENT = join(import.meta.dirname, "../../../osn/client/src");
const ORB = join(import.meta.dirname, "../../../shared/ui/src/ui/orb");

const STATIC_IMPORT =
  /^(?:import|export)\s(?!type\s)[^;]*?from\s*"([^"]+)";$|^import\s*"([^"]+)";$/gm;

function locate(fromFile: string, specifier: string): string | null {
  const authUi = /^@osn\/auth-ui\/(.+)$/.exec(specifier);
  let base: string;
  if (specifier.startsWith(".")) base = resolve(dirname(fromFile), specifier);
  else if (authUi) base = join(AUTH_UI, authUi[1] ?? "");
  else if (specifier === "@osn/client") base = CLIENT;
  else if (specifier === "@osn/client/solid") base = join(CLIENT, "solid");
  else if (specifier === "@shared/ui/ui/orb") base = ORB;
  else return null;
  const file = [base, `${base}.ts`, `${base}.tsx`, join(base, "index.ts")].find(
    (candidate) => existsSync(candidate) && statSync(candidate).isFile(),
  );
  if (file === undefined) throw new Error(`${fromFile} imports ${specifier}: no such file`);
  return file;
}

function staticImports(entry: string): Set<string> {
  const seen = new Set<string>();
  const packages = new Set<string>();
  const queue = [join(SRC, entry)];
  for (let file = queue.pop(); file !== undefined; file = queue.pop()) {
    if (seen.has(file)) continue;
    seen.add(file);
    if (!/\.tsx?$/.test(file)) continue;
    for (const match of readFileSync(file, "utf8").matchAll(STATIC_IMPORT)) {
      const specifier = match[1] ?? match[2] ?? "";
      const target = locate(file, specifier);
      if (target === null) packages.add(specifier);
      else queue.push(target);
    }
  }
  return packages;
}

const LAZY_IMPORT = /\bimport\(\s*"([^"]+)"\s*\)/g;

function chunks(): string[] {
  const found = new Set(["index.tsx"]);
  for (const name of readdirSync(SRC, { recursive: true, encoding: "utf8" })) {
    if (!/\.tsx?$/.test(name)) continue;
    const file = join(SRC, name);
    const code = readFileSync(file, "utf8").replaceAll(/typeof import\("[^"]+"\)/g, "");
    for (const match of code.matchAll(LAZY_IMPORT)) {
      const target = locate(file, match[1] ?? "");
      if (target === null)
        throw new Error(`${name} loads a package on demand: name its chunk here`);
      found.add(relative(SRC, target));
    }
  }
  return [...found].toSorted();
}

describe("where Musubi loads temporal-polyfill", () => {
  it("is in the chunks that count calendar days, and in no other", () => {
    const all = chunks();
    expect(all, "the walk finds the pages").toContain("pages/VerifyEmailLinkPage.tsx");
    expect(all, "and the dialogs").toContain("components/ShellDialogSet.tsx");
    expect(all.filter((chunk) => staticImports(chunk).has("@shared/temporal"))).toEqual([
      "../../../osn/auth-ui/src/Register.tsx",
      "components/AuthorizeDeletionWindow.tsx",
      "components/DeletionWindow.tsx",
      "components/SecuritySection.tsx",
    ]);
  });
});
