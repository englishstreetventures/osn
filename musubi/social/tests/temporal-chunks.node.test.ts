import { existsSync, readFileSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

import { describe, expect, it } from "vitest";

const SRC = join(import.meta.dirname, "../src");
const AUTH_UI = join(import.meta.dirname, "../../../osn/auth-ui/src");
const CLIENT = join(import.meta.dirname, "../../../osn/client/src");

const STATIC_IMPORT =
  /^(?:import|export)\s(?!type\s)[^;]*?from\s*"([^"]+)";$|^import\s*"([^"]+)";$/gm;

function locate(fromFile: string, specifier: string): string | null {
  const authUi = /^@osn\/auth-ui\/(.+)$/.exec(specifier);
  let base: string;
  if (specifier.startsWith(".")) base = resolve(dirname(fromFile), specifier);
  else if (authUi) base = join(AUTH_UI, authUi[1] ?? "");
  else if (specifier === "@osn/client") base = CLIENT;
  else if (specifier === "@osn/client/solid") base = join(CLIENT, "solid");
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

describe("where Musubi loads temporal-polyfill", () => {
  it.each([
    "index.tsx",
    "components/Sidebar.tsx",
    "components/MobileChrome.tsx",
    "components/ShellNotices.tsx",
    "components/AccountBannerStack.tsx",
    "components/StepUpSheet.tsx",
    "pages/ConnectionsPage.tsx",
    "pages/DiscoverPage.tsx",
    "pages/SearchPage.tsx",
    "pages/OrganisationsPage.tsx",
    "pages/OrgDetailPage.tsx",
    "pages/SettingsPage.tsx",
    "pages/DeleteAccountPage.tsx",
    "pages/ConfirmRequestPage.tsx",
    "pages/AuthorizePage.tsx",
  ])("%s does not, since nothing it shows needs Temporal", (entry) => {
    const packages = staticImports(entry);
    expect(packages, "the walk follows imports").toContain("solid-js");
    expect(packages).not.toContain("@shared/temporal");
  });

  it.each(["components/AuthDialogs.tsx", "components/DeletionWindow.tsx"])(
    "%s does, so the walk can see it",
    (entry) => {
      expect(staticImports(entry)).toContain("@shared/temporal");
    },
  );
});
