import { existsSync } from "node:fs";
import { join } from "node:path";

function xcodeTools(): string | null {
  if (process.platform !== "darwin") return null;
  const found = Bun.spawnSync(["/usr/bin/xcode-select", "-p"], { stderr: "ignore" });
  const bin = join(found.stdout.toString().trim(), "usr/bin");
  return found.exitCode === 0 && existsSync(join(bin, "git")) ? bin : null;
}

const tools = xcodeTools();
const first = tools === null ? "" : `${tools}:`;

/**
 * The system's folders, with the real `git` ahead of Apple's `/usr/bin/git`.
 * Apple's runs `xcodebuild -license check`, about half a second, the first
 * time it is called under each new `HOME`.
 */
export const SYSTEM_PATH = `${first}/usr/bin:/bin`;

if (first !== "" && !(process.env.PATH ?? "").startsWith(first)) {
  process.env.PATH = `${first}${process.env.PATH ?? "/usr/bin:/bin"}`;
}
