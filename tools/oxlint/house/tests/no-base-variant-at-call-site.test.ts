import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const packageDirectory = dirname(dirname(fileURLToPath(import.meta.url)));
const pluginEntry = join(packageDirectory, "index.ts");

type Diagnostic = {
  message: string;
  code: string;
  filename: string;
};

const fixtures = {
  "component-class.tsx": `
import { Modal } from "@shared/ui/ui/modal";
export const a = <Modal class="base:max-w-lg base:bg-bg">x</Modal>;
`,
  "member-component.tsx": `
import { Dialog } from "@shared/ui/ui/dialog";
export const b = <Dialog.Panel class="base:p-0">x</Dialog.Panel>;
`,
  "class-name.tsx": `
import { Modal } from "@shared/ui/ui/modal";
export const c = <Modal className="base:rounded-none">x</Modal>;
`,
  "variant-prefixed.tsx": `
import { Modal } from "@shared/ui/ui/modal";
export const d = <Modal class="md:base:max-h-none">x</Modal>;
`,
  "through-clsx.tsx": `
import { Modal } from "@shared/ui/ui/modal";
export const e = <Modal class={clsx("base:w-full", on && "base:p-6")}>x</Modal>;
`,
  "class-list.tsx": `
import { Modal } from "@shared/ui/ui/modal";
export const f = <Modal classList={{ "base:hidden": closed }}>x</Modal>;
`,
  "template-literal.tsx": `
import { Modal } from "@shared/ui/ui/modal";
export const g = <Modal class={\`base:gap-4 \${extra}\`}>x</Modal>;
`,
  "own-element.tsx": `
export const h = <div class="base:max-w-lg base:bg-bg">x</div>;
`,
  "plain-utility.tsx": `
import { Modal } from "@shared/ui/ui/modal";
export const i = <Modal class="max-w-lg bg-bg">x</Modal>;
`,
  "base-substring.tsx": `
import { Modal } from "@shared/ui/ui/modal";
export const j = <Modal class="bg-base-ground database-row">x</Modal>;
`,
  "other-prop.tsx": `
import { Modal } from "@shared/ui/ui/modal";
export const k = <Modal label="base:max-w-lg">x</Modal>;
`,
  "third-party-target.tsx": `
import { Dialog as KobalteDialog } from "@kobalte/core/dialog";
export const l = <KobalteDialog.Overlay class="base:fixed base:inset-0">x</KobalteDialog.Overlay>;
`,
  "relative-import.tsx": `
import { Input } from "./input";
export const m = <Input class="base:flex-1" />;
`,
  "unresolved.tsx": `
export const n = <Whatever class="base:p-4">x</Whatever>;
`,
} as const;

let fixtureDirectory: string;

function lintFixtures(): Diagnostic[] {
  const result = Bun.spawnSync({
    cmd: [
      "bunx",
      "--bun",
      "oxlint",
      "-c",
      join(fixtureDirectory, "oxlintrc.json"),
      "--format=json",
      ".",
    ],
    cwd: fixtureDirectory,
    stdout: "pipe",
    stderr: "pipe",
  });
  const parsed: { diagnostics?: Diagnostic[] } = JSON.parse(result.stdout.toString());
  return parsed.diagnostics ?? [];
}

function reportedFiles(diagnostics: Diagnostic[]): string[] {
  return [...new Set(diagnostics.map((d) => d.filename.split("/").at(-1) ?? ""))].toSorted();
}

describe("house/no-base-variant-at-call-site", () => {
  let diagnostics: Diagnostic[];

  beforeAll(() => {
    fixtureDirectory = mkdtempSync(join(tmpdir(), "house-base-variant-"));
    writeFileSync(
      join(fixtureDirectory, "oxlintrc.json"),
      JSON.stringify({
        plugins: [],
        categories: { correctness: "off" },
        rules: { "house/no-base-variant-at-call-site": "error" },
        jsPlugins: [{ name: "house", specifier: pluginEntry }],
      }),
    );
    for (const [name, source] of Object.entries(fixtures)) {
      writeFileSync(join(fixtureDirectory, name), source);
    }
    diagnostics = lintFixtures();
  });

  afterAll(() => {
    rmSync(fixtureDirectory, { recursive: true, force: true });
  });

  it("reports a `base:` class on a component, in every shape a class is written", () => {
    expect(reportedFiles(diagnostics)).toEqual([
      "class-list.tsx",
      "class-name.tsx",
      "component-class.tsx",
      "member-component.tsx",
      "relative-import.tsx",
      "template-literal.tsx",
      "through-clsx.tsx",
      "variant-prefixed.tsx",
    ]);
  });

  it("leaves a component's own markup alone, which is what `base:` is for", () => {
    expect(diagnostics.filter((d) => d.filename.endsWith("own-element.tsx"))).toHaveLength(0);
  });

  it("says nothing about the correct form", () => {
    expect(diagnostics.filter((d) => d.filename.endsWith("plain-utility.tsx"))).toHaveLength(0);
  });

  it("matches the variant, not the letters", () => {
    expect(diagnostics.filter((d) => d.filename.endsWith("base-substring.tsx"))).toHaveLength(0);
  });

  it("only looks at class attributes", () => {
    expect(diagnostics.filter((d) => d.filename.endsWith("other-prop.tsx"))).toHaveLength(0);
  });

  it("leaves a third-party target alone, because there is no tie to have", () => {
    expect(diagnostics.filter((d) => d.filename.endsWith("third-party-target.tsx"))).toHaveLength(
      0,
    );
  });

  it("says nothing about a component it cannot resolve", () => {
    expect(diagnostics.filter((d) => d.filename.endsWith("unresolved.tsx"))).toHaveLength(0);
  });

  it("reports once per offending utility, so a pair is two findings", () => {
    expect(diagnostics.filter((d) => d.filename.endsWith("component-class.tsx"))).toHaveLength(2);
  });

  it("quotes the utility as written, variants and all", () => {
    const message = diagnostics.find((d) => d.filename.endsWith("variant-prefixed.tsx"))?.message;
    expect(message).toContain("`md:base:max-h-none`");
  });

  it("names the component, so the message says where to look", () => {
    expect(diagnostics.find((d) => d.filename.endsWith("member-component.tsx"))?.message).toContain(
      "<Dialog.Panel>",
    );
  });
});
