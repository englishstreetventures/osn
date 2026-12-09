import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";

const HOST = /(?<![\w./-])(?:[a-z0-9-]+\.)+[a-z]{2,}(?![\w.-])/g;

const FILE_EXTENSIONS = new Set(["ts", "js", "mjs", "cjs", "sql", "json", "jsonc", "toml", "md"]);

const STRING = /"(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*'|`(?:[^`\\]|\\.)*`/g;

const ALLOWED: ReadonlySet<string> = new Set(["cireweddings.com", "musubi.social"]);

const NOT_A_HOST_OPEN = /\bnotAHost\(\s*$/;
const NOT_A_HOST_CLOSE = /^\s*,?\s*\)/;

const THIRD_PARTY: ReadonlySet<string> = new Set(["cdn.growthbook.io"]);

const SCOPED_SPECIFIER = /^(["'`])@[a-z0-9][\w.-]*\/[\w./-]+\1$/;

function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return sources(path);
    return entry.name.endsWith(".ts") ? [path] : [];
  });
}

/**
 * Each host in a string literal outside comments, as `file:line: host`. A
 * template's `${…}` holes read as one label, so `id.${stage}.zone.test`
 * still shows. A `cireweddings.com` or `musubi.social` is allowed only in a
 * literal passed alone to `notAHost(…)`, and a scoped package's module
 * specifier is no host.
 */
export function literalHosts(file: string, text: string): string[] {
  const withoutBlocks = text.replace(/\/\*[\s\S]*?\*\//g, (block) => block.replace(/[^\n]/g, " "));
  const code = withoutBlocks
    .split("\n")
    .map((line) => {
      const comment = /(?:^|\s)\/\/.*$/.exec(line);
      return comment === null ? line : line.slice(0, comment.index).padEnd(line.length);
    })
    .join("\n");
  return [...code.matchAll(STRING)].flatMap((literal) => {
    if (SCOPED_SPECIFIER.test(literal[0])) return [];
    const start = literal.index ?? 0;
    const end = start + literal[0].length;
    const markedNotAHost =
      NOT_A_HOST_OPEN.test(code.slice(0, start)) && NOT_A_HOST_CLOSE.test(code.slice(end));
    const lineOf = (offset: number) => code.slice(0, start + offset).split("\n").length - 1;
    const body = literal[0]
      .replace(/\$\{[^}]*\}/g, (hole) => "x".padEnd(hole.length, "x"))
      .replaceAll("//", "  ");
    return [...body.matchAll(HOST)]
      .filter((match) => !FILE_EXTENSIONS.has(match[0].slice(match[0].lastIndexOf(".") + 1)))
      .filter((match) => !THIRD_PARTY.has(match[0]))
      .filter((match) => !(ALLOWED.has(match[0]) && markedNotAHost))
      .map((match) => `${file}:${lineOf(match.index ?? 0) + 1}: ${match[0]}`);
  });
}

/**
 * Every literal host in a stack package's source, its `alchemy.run.ts` and
 * each `.ts` file under `src/`, as `file:line: host` with the file relative to
 * the package.
 */
export function stackLiteralHosts(packageDir: string): string[] {
  const files = [join(packageDir, "alchemy.run.ts"), ...sources(join(packageDir, "src"))];
  return files.flatMap((path) =>
    literalHosts(relative(packageDir, path), readFileSync(path, "utf8")),
  );
}
