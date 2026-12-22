import { existsSync, readFileSync, statSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";

import { describe, expect, it } from "vitest";

import viteConfig, { barrelIsSideEffectFree } from "../vite.config";

const AUTHENTICATION_METHOD = "@simplewebauthn/browser/esm/methods/startAuthentication.js";
const REGISTRATION_METHOD = "@simplewebauthn/browser/esm/methods/startRegistration.js";
const BARREL = "@simplewebauthn/browser/esm/index.js";

const emptyGraph = {
  getModuleInfo: () => null,
  getModuleIds: () => ([] as string[]).values(),
};

async function manualChunks() {
  const config = await viteConfig({ command: "build", mode: "production" });
  const output = config.build?.rollupOptions?.output;
  if (output === undefined || Array.isArray(output)) {
    throw new Error("expected build.rollupOptions.output to be a single output config");
  }
  const chunker = output.manualChunks;
  if (typeof chunker !== "function") {
    throw new Error("expected build.rollupOptions.output.manualChunks to be a function");
  }
  return (id: string) => chunker(id, emptyGraph);
}

function packageRoot(): string {
  const require = createRequire(import.meta.url);
  return resolve(dirname(require.resolve("@simplewebauthn/browser")), "..");
}

function readSource(relativePath: string): string {
  return readFileSync(new URL(relativePath, import.meta.url), "utf8");
}

function ceremonyImports(relativePath: string): string {
  const match = /import\s*\{([^}]*)\}\s*from\s*"@simplewebauthn\/browser"/.exec(
    readSource(relativePath),
  );
  if (match === null)
    throw new Error(`${relativePath} imports nothing from @simplewebauthn/browser`);
  return match[1] ?? "";
}

const SRC = new URL("../src/", import.meta.url).pathname;

const STATIC_IMPORT =
  /^(?:import|export)\s(?!type\s)[^;]*?from\s*"([^"]+)";$|^import\s*"([^"]+)";$/gm;

function resolveSource(fromFile: string, specifier: string): string | null {
  const base = resolve(dirname(fromFile), specifier);
  for (const candidate of [base, `${base}.ts`, `${base}.tsx`, join(base, "index.ts")]) {
    if (existsSync(candidate) && statSync(candidate).isFile()) return candidate;
  }
  return null;
}

function staticGraph(entry: string): Set<string> {
  const reached = new Set<string>();
  const queue = [join(SRC, entry)];
  for (let file = queue.pop(); file !== undefined; file = queue.pop()) {
    const name = file.slice(SRC.length);
    if (reached.has(name)) continue;
    reached.add(name);
    if (!/\.tsx?$/.test(file)) continue;
    for (const match of readFileSync(file, "utf8").matchAll(STATIC_IMPORT)) {
      const specifier = match[1] ?? match[2] ?? "";
      if (!specifier.startsWith(".")) {
        reached.add(specifier);
        continue;
      }
      const target = resolveSource(file, specifier);
      if (target === null) throw new Error(`${name} imports ${specifier}, which does not resolve`);
      queue.push(target);
    }
  }
  return reached;
}

describe("webauthn chunk split", () => {
  it("puts each ceremony's method file in its own named chunk", async () => {
    const chunkFor = await manualChunks();
    expect(chunkFor(`/repo/node_modules/${AUTHENTICATION_METHOD}`)).toBe("webauthn-authentication");
    expect(chunkFor(`/repo/node_modules/${REGISTRATION_METHOD}`)).toBe("webauthn-registration");
  });

  it("leaves every other module to Rollup's own chunking", async () => {
    const chunkFor = await manualChunks();
    expect(chunkFor("/repo/node_modules/solid-js/dist/solid.js")).toBeUndefined();
    expect(chunkFor("/repo/musubi/social/src/App.tsx")).toBeUndefined();
    expect(chunkFor(`/repo/node_modules/${BARREL}`)).toBeUndefined();
  });

  it("matches file paths the installed package actually ships", () => {
    const root = packageRoot();
    for (const shipped of [BARREL, AUTHENTICATION_METHOD, REGISTRATION_METHOD]) {
      const path = join(root, shipped.replace("@simplewebauthn/browser/", ""));
      expect(existsSync(path), `${shipped} is no longer shipped at that path`).toBe(true);
    }
  });

  it("keeps the always-mounted banner off the registration module", () => {
    const banner = readSource("../src/components/SecurityEventsBannerMount.tsx");
    expect(banner).toContain("../lib/webauthn-ceremony");
    expect(banner).not.toContain("webauthn-registration");
    const security = readSource("../src/components/SecuritySection.tsx");
    expect(security).toContain("../lib/webauthn-registration");
  });

  it("keeps the entry chunk off the banner stack", () => {
    const gate = readSource("../src/components/AccountBanners.tsx");
    const staticSpecifiers = [...gate.matchAll(/^import\s[^;]*?from\s*"([^"]+)";$/gm)].map(
      (m) => m[1],
    );
    expect(staticSpecifiers.toSorted()).toEqual(["@osn/client/solid", "solid-js"]);
    expect(gate).toMatch(/lazy\(\s*\(\)\s*=>\s*import\(\s*"\.\/AccountBannerStack"\s*\)\s*\)/);
  });

  it("keeps the entry chunk off the sign-in and create-account dialogs", () => {
    const entry = staticGraph("index.tsx");
    expect(entry, "the walk reaches the dialogs' provider").toContain(
      "components/ShellDialogs.tsx",
    );
    for (const dialogModule of ["components/ShellDialogSet.tsx", "components/AuthDialogs.tsx"]) {
      expect(entry, `${dialogModule} is in the entry chunk`).not.toContain(dialogModule);
    }
    expect([...entry].filter((specifier) => specifier.startsWith("@osn/auth-ui"))).toEqual([
      "@osn/auth-ui/pending-waits",
    ]);
    const waits = readSource("../../../osn/auth-ui/src/pending-waits.ts");
    expect(waits, "the one module of @osn/auth-ui in the entry chunk imports nothing").not.toMatch(
      /\bimport\b[^\n]*["(]|\bfrom\s*"/,
    );

    const provider = readSource("../src/components/ShellDialogs.tsx");
    expect([...provider.matchAll(/\bimport\(\s*"([^"]+)"\s*\)/g)].map((m) => m[1])).toEqual([
      "./ShellDialogSet",
    ]);
  });

  it("keeps the sign-in dialog off a static registration import", () => {
    const deferred = readSource("../src/lib/webauthn-registration-deferred.ts");
    expect(deferred).toMatch(/await import\(\s*"\.\/webauthn-registration"\s*\)/);
    expect(ceremonyImports("../src/lib/webauthn-registration.ts")).toContain("startRegistration");

    for (const shell of [
      "../src/components/AuthDialogs.tsx",
      "../src/components/AuthorizeSignIn.tsx",
    ]) {
      const source = readSource(shell);
      expect(source).toContain("webauthn-registration-deferred");
      expect(source).not.toMatch(/from "\.\.\/lib\/webauthn-registration"/);
    }
  });

  it("keeps the two ceremony wrappers in separate modules", () => {
    expect(ceremonyImports("../src/lib/webauthn-ceremony.ts")).toContain("startAuthentication");
    expect(ceremonyImports("../src/lib/webauthn-ceremony.ts")).not.toContain("startRegistration");
    expect(ceremonyImports("../src/lib/webauthn-registration.ts")).toContain("startRegistration");
    expect(ceremonyImports("../src/lib/webauthn-registration.ts")).not.toContain(
      "startAuthentication",
    );
  });
});

describe("barrelIsSideEffectFree", () => {
  it("accepts the barrel the installed package actually ships", () => {
    const barrel = readFileSync(join(packageRoot(), "esm/index.js"), "utf8");
    expect(barrelIsSideEffectFree(barrel)).toBe(true);
  });

  it("rejects a barrel that runs anything", () => {
    expect(barrelIsSideEffectFree("export * from './a.js';\nnavigator.credentials;")).toBe(false);
    expect(barrelIsSideEffectFree("import './polyfill.js';\nexport * from './a.js';")).toBe(false);
    expect(barrelIsSideEffectFree("export const VERSION = 1;")).toBe(false);
    expect(barrelIsSideEffectFree("")).toBe(false);
  });

  it("ignores blank lines and line comments", () => {
    expect(barrelIsSideEffectFree("// re-exports\n\nexport * from './a.js';\n")).toBe(true);
  });
});
