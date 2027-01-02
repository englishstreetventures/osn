import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const packageDir = fileURLToPath(new URL("../..", import.meta.url));

const PROVIDER = "@alchemy.run/cloudflare";

function installedDir(name: string, from: string): string {
  let dir = dirname(createRequire(join(from, "index.js")).resolve(name));
  for (;;) {
    const manifest = join(dir, "package.json");
    if (
      existsSync(manifest) &&
      (JSON.parse(readFileSync(manifest, "utf8")) as { readonly name?: string }).name === name
    ) {
      return dir;
    }
    const parent = dirname(dir);
    if (parent === dir) throw new Error(`no ${name} package.json above its entry point`);
    dir = parent;
  }
}

/**
 * The installed Alchemy Cloudflare provider's root directory, as this package
 * resolves it: the tests of the repository's patch to it, and of what its
 * bundler sets, load its `src/` and `lib/` copies from here by computed path,
 * which keeps the type-checker out of its source.
 */
export function cloudflareDir(): string {
  return installedDir(PROVIDER, packageDir);
}

/** The root directory of the Alchemy that provider loads, whose bundler builds its Workers. */
export function alchemyDir(): string {
  return installedDir("alchemy", cloudflareDir());
}
