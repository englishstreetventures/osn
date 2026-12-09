import {
  appendFileSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";

const [world, tool, ...args] = process.argv.slice(2);
if (world === undefined || tool === undefined) {
  process.stderr.write("usage: fake-apt.ts <world> <tool> [args...]\n");
  process.exit(2);
}

const mirror = join(world, "mirror");
const lists = join(world, "root", "var", "lib", "apt", "lists");
const archives = join(world, "root", "var", "cache", "apt", "archives");

const log = (line: string) => appendFileSync(join(world, "log"), `${line}\n`);

const sha256 = (path: string) =>
  new Bun.CryptoHasher("sha256").update(readFileSync(path)).digest("hex");

const worldFile = (name: string) =>
  existsSync(join(world, name)) ? readFileSync(join(world, name), "utf8") : undefined;

function aptConf(): string {
  const conf = join(world, "root", "etc", "apt", "apt.conf.d");
  return readdirSync(conf)
    .map((file) => readFileSync(join(conf, file), "utf8"))
    .join("\n");
}

const KEPT_INDEX =
  "W: Some index files failed to download. They have been ignored, or old ones used instead.\n";

const UPDATE_SHARE_SECONDS = 60;

function unresolvedSeconds(): number {
  const option = (name: string, fallback: number) => {
    const set = new RegExp(`(?:^|\\s)${name}:(\\d+)`).exec(process.env.RES_OPTIONS ?? "");
    return set?.[1] === undefined ? fallback : Number(set[1]);
  };
  const srv = !aptConf().includes('Acquire::EnableSrvRecords "false";');
  return 10 * (srv ? 2 : 1) * option("timeout", 5) * option("attempts", 2);
}

function update(): number {
  const untrusted = worldFile("update-untrusted");
  if (untrusted !== undefined) {
    process.stderr.write(untrusted);
    if (aptConf().includes('APT::Update::Auth-Failure { "false"; };')) {
      process.stderr.write(
        "E: Problem executing scripts APT::Update::Auth-Failure 'false'\nE: Sub-process returned an error code\n",
      );
      return 100;
    }
    process.stderr.write(KEPT_INDEX);
    return 0;
  }
  const unresolvable = worldFile("unresolvable");
  if (unresolvable === undefined) {
    mkdirSync(lists, { recursive: true });
    copyFileSync(join(mirror, "Packages"), join(lists, "Packages"));
    return 0;
  }
  process.stdout.write(unresolvable);
  if (unresolvedSeconds() > UPDATE_SHARE_SECONDS) return 124;
  process.stderr.write(KEPT_INDEX);
  return 0;
}

const ticks = () =>
  readFileSync(join(world, "log"), "utf8")
    .split("\n")
    .filter((line) => line === "sleep 1").length;

function lockHolder(): string | undefined {
  const [pid, until] = (worldFile("dpkg-lock") ?? "").trim().split(" ");
  if (pid === undefined || pid === "") return undefined;
  return until === "never" || ticks() < Number(until) ? pid : undefined;
}

function holdLock(pid: string, more: string): void {
  const until = more.trim() === "never" ? "never" : String(ticks() + Number(more));
  writeFileSync(join(world, "dpkg-lock"), `${pid} ${until}\n`);
}

function configure(): number {
  const fails = worldFile("dpkg-fails");
  if (fails !== undefined) {
    log("dpkg --configure -a failed");
    process.stderr.write(fails);
    return 2;
  }
  const holder = lockHolder();
  if (holder !== undefined) {
    log("dpkg --configure -a refused");
    process.stderr.write(
      `dpkg: error: dpkg database lock was locked by /usr/bin/dpkg process with pid ${holder}\nNote: removing the lock file is always wrong, can damage the locked area\nand the entire system. See <https://wiki.debian.org/Teams/Dpkg/FAQ#db-lock>.\n`,
    );
    return 2;
  }
  log("dpkg --configure -a");
  return 0;
}

function aptLock(): boolean {
  const timeout = Number(/DPkg::Lock::Timeout "(\d+)";/.exec(aptConf())?.[1] ?? "0");
  let holder = lockHolder();
  if (holder !== undefined && timeout > 0) {
    log("apt-get waits for dpkg's lock");
    process.stdout.write(
      `Waiting for cache lock: Could not get lock /var/lib/dpkg/lock. It is held by process ${holder} (dpkg)...\n`,
    );
    for (let tried = 1; holder !== undefined; tried += 1) {
      log("sleep 1");
      if (tried >= timeout) break;
      holder = lockHolder();
    }
  }
  if (holder === undefined) return true;
  process.stderr.write(
    `E: Could not get lock /var/lib/dpkg/lock. It is held by process ${holder} (dpkg)\nE: Unable to lock the administration directory (/var/lib/dpkg/), is another process using it?\n`,
  );
  return false;
}

function records(): { readonly text: string; readonly fields: ReadonlyMap<string, string> }[] {
  const index = join(lists, "Packages");
  if (!existsSync(index)) return [];
  return readFileSync(index, "utf8")
    .split(/\n\s*\n/)
    .filter((text) => text.trim() !== "")
    .map((text) => ({
      text: text.trim(),
      fields: new Map(
        text
          .trim()
          .split("\n")
          .map((line) => [
            line.slice(0, line.indexOf(":")),
            line.slice(line.indexOf(":") + 1).trim(),
          ]),
      ),
    }));
}

function aptCacheShow(): number {
  const wanted = args.filter((one) => !one.startsWith("-") && one !== "show");
  if (args[0] !== "show" || wanted.length !== 1 || !wanted[0]?.includes("=")) {
    process.stderr.write(`fake apt-cache: unexpected arguments: ${args.join(" ")}\n`);
    return 2;
  }
  const [name, version] = wanted[0].split("=", 2);
  log(`apt-cache show ${wanted[0]}`);
  const found = records().filter(
    (one) => one.fields.get("Package") === name && one.fields.get("Version") === version,
  );
  if (found.length === 0) {
    process.stderr.write("E: No packages found\n");
    return 100;
  }
  process.stdout.write(`${found.map((one) => one.text).join("\n\n")}\n\n`);
  return 0;
}

function installDeps(): number {
  const updated = update();
  if (updated !== 0) return updated;
  log("install-deps");
  const taken = worldFile("lock-at-install");
  if (taken !== undefined && !readFileSync(join(world, "log"), "utf8").includes("lock taken\n")) {
    log("another process: lock taken");
    holdLock("4242", taken);
  }
  if (!aptLock()) return 100;
  const leave = worldFile("leave-dpkg");
  if (leave !== undefined && !readFileSync(join(world, "log"), "utf8").includes("dpkg left\n")) {
    log("install-deps cut at the limit: dpkg left");
    holdLock("3014", leave);
    return 124;
  }
  const fail = worldFile("fail");
  if (fail !== undefined) {
    process.stderr.write(fail === "" ? "E: Unable to fetch some archives\n" : fail);
    return 100;
  }
  mkdirSync(archives, { recursive: true });
  for (const entry of readdirSync(archives).toSorted()) log(`archive ${entry}`);
  const needed = readFileSync(join(world, "needed"), "utf8").split("\n").filter(Boolean);
  const absent = needed.filter((file) => !existsSync(join(archives, file)));
  if (absent.length > 0 && worldFile("unresolvable") !== undefined) {
    for (const file of absent) {
      process.stderr.write(
        `Err:1 http://azure.archive.ubuntu.com/ubuntu resolute/universe all ${file}\n  Temporary failure resolving 'azure.archive.ubuntu.com'\n`,
      );
    }
    process.stderr.write(
      "E: Unable to fetch some archives, maybe run apt update or try with --fix-missing?\n",
    );
    return 100;
  }
  for (const file of needed) {
    const inArchive = join(archives, file);
    let from = "archive";
    if (!existsSync(inArchive)) {
      copyFileSync(join(mirror, file), inArchive);
      log(`downloaded ${file}`);
      from = "network";
    }
    log(`installed ${file} ${sha256(inArchive)} ${from}`);
  }
  return 0;
}

function dryRun(): number {
  log("install-deps --dry-run");
  if (worldFile("unsupported") !== undefined) {
    process.stderr.write(
      "Cannot install dependencies for ubuntu26.04-x64 with Playwright 1.64.1!\n",
    );
    return 0;
  }
  const missing = (worldFile("missing") ?? "").split("\n").filter(Boolean).toSorted();
  if (missing.length === 0) {
    process.stdout.write("All system dependencies are installed.\n");
    return 0;
  }
  process.stdout.write(
    `Missing system dependencies (${missing.length}):\n${missing.map((one) => `  ${one}\n`).join("")}`,
  );
  return 1;
}

function main(): number {
  switch (tool) {
    case "apt-get":
      if (args.length === 1 && args[0] === "update") {
        log("apt-get update");
        const unreachable = worldFile("update-fails");
        if (unreachable !== undefined) {
          process.stdout.write(unreachable);
          return 100;
        }
        return update();
      }
      break;
    case "apt-cache":
      return aptCacheShow();
    case "dpkg":
      if (args.join(" ") === "--configure -a") return configure();
      break;
    case "bunx":
      if (args.join(" ") === "--no-install playwright install-deps chromium") return installDeps();
      if (args.join(" ") === "--no-install playwright install-deps --dry-run chromium") {
        return dryRun();
      }
      break;
    default:
      break;
  }
  process.stderr.write(`fake ${tool}: unexpected arguments: ${args.join(" ")}\n`);
  return 2;
}

process.exit(main());
