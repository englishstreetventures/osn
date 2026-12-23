import { readdirSync } from "node:fs";
import { join } from "node:path";

/** The `.astro` files under `src/` that the program does not load. */
export function uncheckedAstroFiles(
  astroFiles: readonly string[],
  programFiles: readonly string[],
): string[] {
  const loaded = new Set(programFiles);
  return astroFiles.filter((file) => !loaded.has(file));
}

if (import.meta.main) {
  const site = process.cwd();
  const pretty = process.stdout.isTTY ? ["--pretty"] : [];
  const run = Bun.spawnSync(
    [
      process.execPath,
      "check",
      "--no-script",
      "-p",
      site,
      "--runExternalCode",
      "--listFiles",
      ...pretty,
    ],
    { cwd: site, stderr: "inherit" },
  );

  const lines = run.stdout.toString().split("\n");
  const isListed = (line: string) =>
    /^(\/|bundled:\/\/\/)/.test(line) && !line.includes("): error TS");
  const loaded = lines.filter(isListed);
  const report = lines.filter((line) => !isListed(line)).join("\n");
  if (report.trim()) process.stdout.write(`${report.trimEnd()}\n`);
  if (run.exitCode !== 0) process.exit(run.exitCode ?? 1);

  const src = join(site, "src");
  const astro = readdirSync(src, { recursive: true, encoding: "utf8" })
    .filter((path) => path.endsWith(".astro"))
    .map((path) => join(src, path));
  const missing = uncheckedAstroFiles(astro, loaded);
  if (astro.length === 0 || missing.length > 0) {
    const say = (line: string) => process.stderr.write(`${line}\n`);
    say(
      `astro-typecheck: ${astro.length - missing.length} of ${astro.length} .astro files under src/ were type-checked.`,
    );
    for (const file of missing) say(`   not checked: ${file.slice(site.length + 1)}`);
    say(
      '   Register the mapper in tsconfig.json: "contentMappers": [{ "package": "@astrojs/ts-content-mapper", "extensions": [".astro"] }]',
    );
    process.exit(1);
  }
}
