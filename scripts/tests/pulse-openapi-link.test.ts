// The Pulse Swift client is generated from `Sources/PulseAPI/openapi.json`,
// which must be a relative symlink to `shared/openapi/pulse.json`: that file is
// the one `openapi:generate` writes and CI's drift check compares, so a plain
// copy beside it would go stale with nothing to notice.

import { expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { readlinkSync, realpathSync } from "node:fs";
import { join } from "node:path";

const root = join(import.meta.dir, "..", "..");
const LINK = "shared/swift/OSNShared/Sources/PulseAPI/openapi.json";

test("PulseAPI's openapi.json is a symlink git records, to shared/openapi/pulse.json", () => {
  const entry = spawnSync("git", ["ls-files", "--stage", "--", LINK], {
    cwd: root,
    encoding: "utf8",
  });
  expect(entry.status).toBe(0);
  expect(entry.stdout.split(" ")[0]).toBe("120000");
  expect(readlinkSync(join(root, LINK))).toBe("../../../../openapi/pulse.json");
  expect(realpathSync(join(root, LINK))).toBe(
    realpathSync(join(root, "shared/openapi/pulse.json")),
  );
});
