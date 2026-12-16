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
  "notice-alert-child.tsx": `
import { Notice, NoticeAction } from "@shared/ui/ui/notice";
export const a = (
  <Notice tone="danger" alert>
    Your sessions didn't load. <NoticeAction onClick={retry}>Try again</NoticeAction>
  </Notice>
);
`,
  "notice-alert-expression.tsx": `
import { Notice, NoticeAction } from "@shared/ui/ui/notice";
export const b = (
  <Notice alert={failed()}>
    <Show when={canRetry()}>
      <NoticeAction onClick={retry}>Try again</NoticeAction>
    </Show>
  </Notice>
);
`,
  "role-alert-button.tsx": `
export const c = (
  <div role="alert">
    Saving failed. <button type="button" onClick={retry}>Retry</button>
  </div>
);
`,
  "role-status-link.tsx": `
export const d = (
  <p role="status">
    Saved. <a href="/drafts">See your drafts</a>
  </p>
);
`,
  "aria-live-render-prop.tsx": `
import { Button } from "@shared/ui/ui/button";
export const e = (
  <div aria-live="polite">
    <Show when={undo()}>{(u) => <Button onClick={u()}>Undo</Button>}</Show>
  </div>
);
`,
  "role-log-map.tsx": `
export const f = (
  <ul role="log">
    {items.map((item) => (
      <li>
        {item.text} <button type="button">Dismiss</button>
      </li>
    ))}
  </ul>
);
`,
  "conditional-role.tsx": `
export const g = (
  <div role={failed() ? "alert" : undefined}>
    <input type="checkbox" />
  </div>
);
`,
  "output-select.tsx": `
export const h = (
  <output>
    <select />
  </output>
);
`,
  "show-fallback.tsx": `
export const i = (
  <div role="status">
    <Show when={ready()} fallback={<button type="button">Load</button>}>
      Ready
    </Show>
  </div>
);
`,
  "notice-action-prop.tsx": `
import { Notice, NoticeAction } from "@shared/ui/ui/notice";
export const j = (
  <Notice tone="danger" alert action={<NoticeAction onClick={retry}>Try again</NoticeAction>}>
    Your sessions didn't load.
  </Notice>
);
`,
  "notice-not-alert.tsx": `
import { Notice, NoticeAction } from "@shared/ui/ui/notice";
export const k = (
  <Notice tone="info">
    Your passkey is on this device only. <NoticeAction onClick={add}>Add another</NoticeAction>
  </Notice>
);
`,
  "notice-alert-false.tsx": `
import { Notice, NoticeAction } from "@shared/ui/ui/notice";
export const l = (
  <Notice alert={false}>
    Nothing to say. <NoticeAction onClick={add}>Add</NoticeAction>
  </Notice>
);
`,
  "aria-live-off.tsx": `
export const m = (
  <div aria-live="off">
    <button type="button">Count</button>
  </div>
);
`,
  "sibling-control.tsx": `
export const n = (
  <div>
    <div role="alert">Saving failed.</div>
    <button type="button" onClick={retry}>Retry</button>
  </div>
);
`,
  "words-only.tsx": `
export const o = <div role="status">Saved</div>;
`,
  "other-role.tsx": `
export const p = (
  <div role="group">
    <button type="button">One</button>
  </div>
);
`,
  "held-in-variable.tsx": `
const retryButton = <button type="button" onClick={retry}>Retry</button>;
export const q = <div role="alert">Saving failed. {retryButton}</div>;
`,
  "on-click.tsx": `
export const r = (
  <div role="status">
    Saved. <span onClick={undo}>Undo</span>
  </div>
);
`,
  "tabindex.tsx": `
export const s = (
  <div role="alert">
    <div role="button" tabindex={0}>Retry</div>
  </div>
);
`,
  "iframe.tsx": `
export const t = (
  <div aria-live="polite">
    <iframe src="/receipt" title="Receipt" />
  </div>
);
`,
  "role-in-variable.tsx": `
const announce = failed() ? "alert" : "status";
export const u = (
  <div role={announce}>
    <button type="button">Retry</button>
  </div>
);
`,
  "local-component.tsx": `
import { Notice, NoticeAction } from "@shared/ui/ui/notice";
function TryAgain(props) {
  return <NoticeAction onClick={props.retry}>Try again</NoticeAction>;
}
export const v = (
  <Notice tone="danger" alert>
    Your account didn't load. <TryAgain retry={retry} />
  </Notice>
);
`,
  "tabindex-negative.tsx": `
export const w = (
  <div role="alert">
    <div tabindex="-1">Saving failed.</div>
  </div>
);
`,
  "role-in-variable-not-live.tsx": `
const grouping = "group";
export const x = (
  <div role={grouping}>
    <button type="button">One</button>
  </div>
);
`,
  "words-in-variable-and-component.tsx": `
const words = <strong>Saved</strong>;
const Lead = () => <em>just now</em>;
export const y = (
  <div role="status">
    {words} <Lead />
  </div>
);
`,
  "empty-note-link.tsx": `
export const z = (
  <EmptyNote size="section">
    No connections yet. <a href="/discover">Discover</a> people to connect with.
  </EmptyNote>
);
`,
  "empty-note-after.tsx": `
export const za = (
  <EmptyNote
    size="section"
    after={<><a href="/discover">Discover</a> people to connect with.</>}
    action={<button type="button">Refresh</button>}
  >
    No connections yet.
  </EmptyNote>
);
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

const inFile = (diagnostics: Diagnostic[], name: string) =>
  diagnostics.filter((d) => d.filename.endsWith(name));

describe("house/no-control-in-live-region", () => {
  let diagnostics: Diagnostic[];

  beforeAll(() => {
    fixtureDirectory = mkdtempSync(join(tmpdir(), "house-live-region-"));
    writeFileSync(
      join(fixtureDirectory, "oxlintrc.json"),
      JSON.stringify({
        plugins: [],
        categories: { correctness: "off" },
        rules: { "house/no-control-in-live-region": "error" },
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

  it("reports a control inside every kind of live region, however deep it is written", () => {
    expect(reportedFiles(diagnostics)).toEqual([
      "aria-live-render-prop.tsx",
      "conditional-role.tsx",
      "empty-note-link.tsx",
      "held-in-variable.tsx",
      "iframe.tsx",
      "local-component.tsx",
      "notice-alert-child.tsx",
      "notice-alert-expression.tsx",
      "on-click.tsx",
      "output-select.tsx",
      "role-alert-button.tsx",
      "role-in-variable.tsx",
      "role-log-map.tsx",
      "role-status-link.tsx",
      "show-fallback.tsx",
      "tabindex.tsx",
    ]);
  });

  it("reports a control held in a variable, drawn by a component in the same file, or reached only by its handler or tabindex", () => {
    expect(inFile(diagnostics, "held-in-variable.tsx")[0]?.message).toContain("<button>");
    expect(inFile(diagnostics, "local-component.tsx")[0]?.message).toContain(
      "<TryAgain>, which draws <NoticeAction>",
    );
    expect(inFile(diagnostics, "on-click.tsx")[0]?.message).toContain("<span onClick>");
    expect(inFile(diagnostics, "tabindex.tsx")[0]?.message).toContain("<div tabindex>");
    expect(inFile(diagnostics, "iframe.tsx")[0]?.message).toContain("<iframe>");
    expect(inFile(diagnostics, "role-in-variable.tsx")[0]?.message).toContain('role="alert"');
    expect(inFile(diagnostics, "empty-note-link.tsx")[0]?.message).toContain("<EmptyNote>");
  });

  it("passes words held in a variable or drawn by a component, an element out of the tab order, and a role a variable makes not live", () => {
    expect(inFile(diagnostics, "words-in-variable-and-component.tsx")).toHaveLength(0);
    expect(inFile(diagnostics, "tabindex-negative.tsx")).toHaveLength(0);
    expect(inFile(diagnostics, "role-in-variable-not-live.tsx")).toHaveLength(0);
  });

  it("passes an EmptyNote's link given as its after, and its action", () => {
    expect(inFile(diagnostics, "empty-note-after.tsx")).toHaveLength(0);
  });

  it("passes an action given to a Notice as its action, outside the words it announces", () => {
    expect(inFile(diagnostics, "notice-action-prop.tsx")).toHaveLength(0);
  });

  it("passes a control in a Notice that announces nothing", () => {
    expect(inFile(diagnostics, "notice-not-alert.tsx")).toHaveLength(0);
    expect(inFile(diagnostics, "notice-alert-false.tsx")).toHaveLength(0);
  });

  it("passes a region that is not live", () => {
    expect(inFile(diagnostics, "aria-live-off.tsx")).toHaveLength(0);
    expect(inFile(diagnostics, "other-role.tsx")).toHaveLength(0);
  });

  it("passes a control beside the region rather than in it", () => {
    expect(inFile(diagnostics, "sibling-control.tsx")).toHaveLength(0);
    expect(inFile(diagnostics, "words-only.tsx")).toHaveLength(0);
  });

  it("names the control and the region, and points a Notice at its action", () => {
    const message = inFile(diagnostics, "notice-alert-child.tsx")[0]?.message;
    expect(message).toContain("<NoticeAction>");
    expect(message).toContain("<Notice alert>");
    expect(message).toContain("`action`");
    expect(inFile(diagnostics, "role-status-link.tsx")[0]?.message).toContain('role="status"');
  });
});
