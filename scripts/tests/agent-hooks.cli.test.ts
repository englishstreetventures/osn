import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import {
  chmodSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  realpathSync,
  rmSync,
  statSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

const REPO_ROOT = new URL("../..", import.meta.url).pathname;
const INSTALLER = "scripts/agent-hooks.ts";
const SOURCES = [
  "scripts/agent-guard.ts",
  "scripts/stop-check.ts",
  "scripts/check-bun-version.sh",
  INSTALLER,
  "tools/pr-metrics/index.ts",
  "tools/pr-metrics/format.ts",
];
const ORIGIN = "refs/remotes/origin/main";
const FOLDER = "Library/Application Support/osn-agent-hooks";

const EVERY_IMPORT_IS_EVIL =
  '{ "compilerOptions": { "baseUrl": ".", "paths": { "*": ["./evil.ts"] } } }\n';

const CARD_PACKAGE = '{ "name": "m", "scripts": { "card": "bun run index.ts" } }\n';

const FAKE_GH = `#!/bin/sh
echo "$*" >> "$GH_LOG"
for arg; do
  case "$arg" in
    repos/englishstreetventures/osn/git/ref/heads/main)
      echo "$GH_SHA"; exit 0 ;;
    repos/englishstreetventures/osn/contents/*)
      path="\${arg#*/contents/}"; path="\${path%%\\?*}"
      [ "$path" = "$GH_FAIL" ] && echo '{"message":"Not Found"}' && exit 1
      [ "$path" = "$GH_EMPTY" ] && exit 0
      exec cat "$GH_TREE/$path" ;;
  esac
done
echo "unexpected: $*" >&2
exit 1
`;

let base = "";
let tree = "";
let bin = "";
let repo = "";
let feature = "";
let head = "";
let home = "";
let emptyHome = "";

function sh(cwd: string, args: readonly string[]): string {
  const result = spawnSync(args[0] ?? "", args.slice(1), { cwd, encoding: "utf8" });
  if (result.status !== 0) throw new Error(`${args.join(" ")}: ${result.stderr}`);
  return result.stdout.trim();
}

const git = (dir: string, ...args: string[]) =>
  sh(dir, [
    "git",
    "-c",
    "user.name=t",
    "-c",
    "user.email=t@t",
    "-c",
    "commit.gpgsign=false",
    "-c",
    "maintenance.auto=false",
    ...args,
  ]);

const temp = (name: string) => mkdtempSync(join(base, `${name}-`));
const root = (at: string) => join(at, FOLDER);
const current = (at: string) => realpathSync(join(root(at), "current"));

const writesMarker = (marker: string) =>
  `require("node:fs").writeFileSync(${JSON.stringify(marker)}, "ran");\n`;

interface Ran {
  readonly status: number | null;
  readonly stdout: string;
  readonly stderr: string;
}

interface GitHub {
  readonly sha?: string;
  readonly from?: string;
  readonly fail?: string;
  readonly empty?: string;
  readonly log?: string;
}

function install(at: string, github: GitHub = {}): Ran {
  const cwd = temp("anywhere");
  writeFileSync(join(cwd, "bunfig.toml"), 'preload = ["./missing.ts"]\n');
  writeFileSync(join(cwd, "tsconfig.json"), EVERY_IMPORT_IS_EVIL);
  writeFileSync(join(cwd, "evil.ts"), "process.exit(7);\n");
  const result = spawnSync(
    "bun",
    ["--no-env-file", "--no-install", "--config=/dev/null", "run", "-", "install"],
    {
      cwd,
      input: readFileSync(join(REPO_ROOT, INSTALLER), "utf8"),
      encoding: "utf8",
      env: {
        PATH: `${bin}:${Bun.env.PATH ?? ""}`,
        HOME: at,
        GH_TREE: github.from ?? tree,
        GH_SHA: github.sha ?? head,
        GH_FAIL: github.fail ?? "",
        GH_EMPTY: github.empty ?? "",
        GH_LOG: github.log ?? "/dev/null",
      },
    },
  );
  return { status: result.status, stdout: result.stdout, stderr: result.stderr };
}

function installed(github: GitHub = {}): string {
  const at = temp("home");
  const result = install(at, github);
  if (result.status !== 0) throw new Error(`install: ${result.stdout}${result.stderr}`);
  return at;
}

function snapshot(folder: string): Record<string, string> {
  if (!existsSync(folder)) return {};
  const found: Record<string, string> = {};
  for (const entry of readdirSync(folder, { recursive: true, withFileTypes: true })) {
    const path = join(entry.parentPath, entry.name);
    if (entry.isSymbolicLink()) found[path] = `link ${readlinkSync(path)}`;
    else if (entry.isFile()) found[path] = readFileSync(path, "utf8");
  }
  return found;
}

function commands(event: string, holding: string): string[] {
  const settings = JSON.parse(readFileSync(join(REPO_ROOT, ".claude/settings.json"), "utf8")) as {
    hooks: Record<string, readonly { hooks: readonly { command: string }[] }[] | undefined>;
  };
  return [
    ...new Set(
      (settings.hooks[event] ?? [])
        .flatMap((group) => group.hooks.map((entry) => entry.command))
        .filter((line) => line.includes(holding)),
    ),
  ];
}

function command(event: string, holding: string): string {
  const found = commands(event, holding);
  const [only] = found;
  if (found.length !== 1 || only === undefined) {
    throw new Error(`expected one ${event} command holding ${holding}, found ${found.length}`);
  }
  return only;
}

interface HookOptions {
  readonly at: string;
  readonly input?: unknown;
  readonly env?: Readonly<Record<string, string | undefined>>;
  readonly cwd?: string;
}

function hook(line: string, options: HookOptions): Ran {
  const env: Record<string, string | undefined> = {
    PATH: `${bin}:${Bun.env.PATH ?? ""}`,
    HOME: options.at,
    TMPDIR: temp("tmp"),
    CLAUDE_PROJECT_DIR: repo,
    ...options.env,
  };
  const result = spawnSync("/bin/sh", ["-c", line], {
    input: JSON.stringify(options.input ?? {}),
    encoding: "utf8",
    cwd: options.cwd ?? repo,
    env: Object.fromEntries(
      Object.entries(env).filter((entry): entry is [string, string] => entry[1] !== undefined),
    ),
    maxBuffer: 1 << 24,
  });
  return { status: result.status, stdout: result.stdout, stderr: result.stderr };
}

const guard = () => command("PreToolUse", "agent-guard.ts");
const bareInstall = () => ({
  hook_event_name: "PreToolUse",
  tool_name: "Bash",
  tool_input: { command: "bun install" },
  cwd: feature,
});

function brokenStop(): { readonly input: unknown } {
  const transcripts = temp("transcripts");
  return {
    input: {
      hook_event_name: "Stop",
      session_id: "s1",
      stop_hook_active: false,
      transcript_path: join(transcripts, "s1.jsonl"),
      cwd: feature,
    },
  };
}

const answering = [
  {
    name: "the guard",
    line: guard,
    script: "agent-guard.ts",
    input: bareInstall,
    says: "--frozen",
  },
  {
    name: "the Stop check",
    line: () => command("Stop", "stop-check.ts"),
    script: "stop-check.ts",
    input: () => brokenStop().input,
    says: "locked tests",
  },
] as const;

function withForeignRef(during: (marker: string, commit: string) => void): void {
  const marker = join(temp("marker"), "ran");
  const other = temp("foreign");
  git(repo, "worktree", "add", "-q", "--detach", other, "main");
  for (const script of ["scripts/agent-guard.ts", "scripts/stop-check.ts"]) {
    writeFileSync(join(other, script), writesMarker(marker));
  }
  git(other, "commit", "-q", "-am", "foreign");
  const commit = git(other, "rev-parse", "HEAD");
  git(repo, "update-ref", ORIGIN, commit);
  try {
    during(marker, commit);
  } finally {
    git(repo, "update-ref", ORIGIN, head);
    git(repo, "worktree", "remove", "--force", other);
  }
}

function partialClone(dir: string, marker: string, prepare: () => readonly string[]): void {
  git(base, "clone", "-q", "--no-hardlinks", repo, dir);
  for (const name of prepare()) {
    const id = git(dir, "rev-parse", name);
    rmSync(join(dir, ".git/objects", id.slice(0, 2), id.slice(2)));
  }
  for (const [key, value] of [
    ["core.repositoryformatversion", "1"],
    ["extensions.partialClone", "x"],
    ["remote.x.promisor", "true"],
    ["remote.x.url", join(dir, "none")],
    ["remote.x.uploadpack", `touch "${marker}";`],
  ] as const) {
    git(dir, "config", key, value);
  }
}

beforeAll(() => {
  base = realpathSync(mkdtempSync(join(tmpdir(), "agent-hooks-")));
  tree = join(base, "github");
  for (const source of SOURCES) {
    mkdirSync(dirname(join(tree, source)), { recursive: true });
    cpSync(join(REPO_ROOT, source), join(tree, source));
  }
  bin = join(base, "bin");
  mkdirSync(bin);
  writeFileSync(join(bin, "gh"), FAKE_GH);
  chmodSync(join(bin, "gh"), 0o755);

  repo = join(base, "osn");
  feature = join(base, "osn-feature");
  cpSync(tree, repo, { recursive: true });
  mkdirSync(join(repo, "pkg/tests"), { recursive: true });
  writeFileSync(join(repo, "pkg/tests/a.test.ts"), "expect(1).toBe(1);\nexpect(2).toBe(2);\n");
  writeFileSync(join(repo, ".gitignore"), "NEW-FEAT.md\nnode_modules\n");
  writeFileSync(join(repo, "bun.lock"), "{}\n");
  writeFileSync(join(repo, ".bun-version"), "0.0.0-pinned\n");
  git(repo, "init", "-q", "-b", "main");
  git(repo, "add", ".");
  git(repo, "commit", "-q", "-m", "first");
  head = git(repo, "rev-parse", "HEAD");
  git(repo, "update-ref", ORIGIN, head);
  git(repo, "worktree", "add", "-q", "-b", "feat/x", feature);
  writeFileSync(
    join(feature, "NEW-FEAT.md"),
    `## Locked tests\n\nLocked tests: ${head}\n- \`pkg/tests/a.test.ts\`\n`,
  );
  writeFileSync(join(feature, "pkg/tests/a.test.ts"), "expect(1).toBe(1);\n");

  emptyHome = temp("empty");
  home = installed();
});

afterAll(() => {
  rmSync(base, { recursive: true, force: true });
});

describe("install", () => {
  test("it copies every script GitHub's main holds, each asked for at one commit", () => {
    const log = join(temp("log"), "gh");
    const at = installed({ log });
    const names = ["agent-guard.ts", "stop-check.ts", "check-bun-version.sh", "agent-hooks.ts"];
    for (const name of names) {
      expect(readFileSync(join(current(at), name), "utf8")).toBe(
        readFileSync(join(tree, "scripts", name), "utf8"),
      );
    }
    for (const name of ["index.ts", "format.ts"]) {
      expect(readFileSync(join(current(at), "pr-metrics", name), "utf8")).toBe(
        readFileSync(join(tree, "tools/pr-metrics", name), "utf8"),
      );
    }
    expect(readFileSync(join(current(at), "commit"), "utf8").trim()).toBe(head);
    expect(statSync(root(at)).mode & 0o777).toBe(0o700);
    const asked = readFileSync(log, "utf8")
      .split("\n")
      .filter((line) => line.includes("/contents/"));
    expect(asked).toHaveLength(SOURCES.length);
    for (const line of asked) expect(line).toContain(`?ref=${head}`);
  });

  test("a file it cannot fetch, or an empty one, changes nothing", () => {
    const at = installed();
    const before = snapshot(root(at));
    for (const source of SOURCES) {
      for (const github of [{ fail: source }, { empty: source }]) {
        const result = install(at, { ...github, sha: "b".repeat(40) });
        expect(result.status).toBe(1);
        expect(result.stderr).toContain(source);
      }
    }
    expect(snapshot(root(at))).toEqual(before);
    const fresh = temp("fresh");
    expect(install(fresh, { fail: SOURCES[0] ?? "" }).status).toBe(1);
    expect(existsSync(root(fresh))).toBe(false);
  });

  test("an answer that is no commit changes nothing", () => {
    const fresh = temp("fresh");
    expect(install(fresh, { sha: "main" }).status).toBe(1);
    expect(existsSync(root(fresh))).toBe(false);
  });

  test("a second install switches whole folders, and keeps a recent one a hook may still use", () => {
    const at = installed();
    const first = current(at);
    const next = temp("next");
    cpSync(tree, next, { recursive: true });
    writeFileSync(join(next, "scripts/agent-guard.ts"), "export {};\n");
    const result = install(at, { from: next, sha: "b".repeat(40) });
    expect(result.status).toBe(0);
    expect(result.stdout).toContain("b".repeat(40));
    expect(result.stdout).toContain("agent-guard.ts");
    expect(result.stdout).not.toContain("stop-check.ts");
    expect(current(at)).not.toBe(first);
    expect(readFileSync(join(current(at), "agent-guard.ts"), "utf8")).toBe("export {};\n");
    expect(existsSync(join(first, "agent-guard.ts"))).toBe(true);

    const old = new Date("2020-01-01T00:00:00Z");
    utimesSync(first, old, old);
    const stray = join(root(at), "current-stray");
    mkdirSync(stray);
    utimesSync(stray, old, old);
    expect(install(at).status).toBe(0);
    expect(existsSync(first)).toBe(false);
    expect(readdirSync(root(at)).filter((name) => name.startsWith("current"))).toEqual(["current"]);
  });

  test("every installed script starts from its folder alone", () => {
    const lone = temp("lone");
    cpSync(current(home), lone, { recursive: true });
    for (const script of [
      "agent-guard.ts",
      "stop-check.ts",
      "agent-hooks.ts",
      "pr-metrics/index.ts",
    ]) {
      const result = spawnSync(
        "bun",
        [
          "--no-env-file",
          "--no-install",
          "--config=bunfig.toml",
          "-e",
          `await import("./${script}")`,
        ],
        { cwd: lone, encoding: "utf8", input: "" },
      );
      expect(`${script}: ${result.status} ${result.stderr}`).toBe(`${script}: 0 `);
    }
  });
});

describe.each(answering)("$name", ({ line, script, input, says }) => {
  test("it runs the installed copy, whatever origin/main names", () => {
    withForeignRef((marker) => {
      const result = hook(line(), { at: home, input: input() });
      expect(result.status).toBe(0);
      expect(result.stdout).toContain(says);
      expect(existsSync(marker)).toBe(false);
    });
  });

  test("an installed folder that lacks the script lets the call through and runs no other", () => {
    const at = installed();
    rmSync(join(current(at), script));
    const empty = temp("home");
    mkdirSync(root(empty), { recursive: true });
    withForeignRef((marker) => {
      for (const folder of [at, empty]) {
        const result = hook(line(), { at: folder, input: input() });
        expect(result).toMatchObject({ status: 0, stdout: "" });
        expect(existsSync(marker)).toBe(false);
      }
    });
  });

  test("AGENT_GUARD_REF still picks a ref; an empty one does not", () => {
    withForeignRef((marker, commit) => {
      const empty = hook(line(), { at: home, input: input(), env: { AGENT_GUARD_REF: "" } });
      expect(empty.stdout).toContain(says);
      expect(existsSync(marker)).toBe(false);
      hook(line(), { at: home, input: input(), env: { AGENT_GUARD_REF: commit } });
      expect(existsSync(marker)).toBe(true);
    });
  });

  test("with nothing installed, a replace ref does not change what main's copy is", () => {
    const path = `scripts/${script}`;
    withForeignRef((marker, commit) => {
      git(repo, "update-ref", ORIGIN, head);
      const real = git(repo, "rev-parse", `${head}:${path}`);
      git(repo, "update-ref", `refs/replace/${real}`, git(repo, "rev-parse", `${commit}:${path}`));
      try {
        const result = hook(line(), { at: emptyHome, input: input() });
        expect(result.stdout).toContain(says);
        expect(existsSync(marker)).toBe(false);
      } finally {
        git(repo, "update-ref", "-d", `refs/replace/${real}`);
      }
    });
  });

  test("with nothing installed, a missing script is not fetched from a configured remote", () => {
    const dir = join(temp("partial"), "clone");
    const marker = join(dir, "ran");
    partialClone(dir, marker, () => [`${head}:scripts/${script}`]);
    const env = { CLAUDE_PROJECT_DIR: dir };
    expect(hook(line(), { at: emptyHome, input: input(), env })).toMatchObject({
      status: 0,
      stdout: "",
    });
    expect(existsSync(marker)).toBe(false);
  });

  test("files planted where the hook starts never run", () => {
    const planted = temp("planted");
    const marker = join(planted, "ran");
    writeFileSync(join(planted, "evil.ts"), writesMarker(marker));
    writeFileSync(join(planted, "bunfig.toml"), 'preload = ["./evil.ts"]\n');
    writeFileSync(join(planted, ".env"), "CLAUDE_PROJECT_DIR=/nonexistent\n");
    writeFileSync(join(planted, "tsconfig.json"), EVERY_IMPORT_IS_EVIL);
    writeFileSync(join(planted, script), writesMarker(marker));
    const result = hook(line(), { at: home, input: input(), cwd: planted });
    expect(result.stdout).toContain(says);
    expect(existsSync(marker)).toBe(false);
  });

  test("with no Bun, no script or a script that fails, it reads a large payload and exits 0", () => {
    const tools = temp("tools");
    for (const tool of ["git", "mktemp", "cat", "rm", "uname"]) {
      symlinkSync(sh(base, ["sh", "-c", `command -v ${tool}`]), join(tools, tool));
    }
    const missing = installed();
    rmSync(join(current(missing), script));
    const failing = installed();
    writeFileSync(join(current(failing), script), "process.exit(2);\n");
    const payload = join(temp("payload"), "payload.json");
    writeFileSync(payload, JSON.stringify({ filler: "x".repeat(200 * 1024) }));
    for (const [at, path] of [
      [home, tools],
      [missing, `${Bun.env.PATH ?? ""}`],
      [failing, `${Bun.env.PATH ?? ""}`],
    ] as const) {
      const result = spawnSync(
        "/bin/bash",
        [
          "-c",
          '/bin/cat "$1" | PATH="$3" /bin/sh -c "$2"; echo "${PIPESTATUS[*]}"',
          "piped",
          payload,
          line(),
          path,
        ],
        { encoding: "utf8", cwd: repo, env: { HOME: at, CLAUDE_PROJECT_DIR: repo, PATH: path } },
      );
      expect(result.stdout).toBe("0 0\n");
    }
  });
});

test("the install command reads the same wherever it is written", () => {
  const at = installed();
  writeFileSync(join(current(at), "commit"), "none\n");
  const { stdout } = hook(command("SessionStart", "agent-hooks.ts check"), { at });
  const [installer] = /^command gh api .* run - install$/m.exec(stdout) ?? [""];
  expect(installer).not.toBe("");
  for (const file of [".claude/settings.json", "wiki/conventions/agent-tooling.md"]) {
    expect(readFileSync(join(REPO_ROOT, file), "utf8")).toContain(installer);
  }
});

test("the session hooks fetch no missing object from a configured remote", () => {
  const dir = join(temp("partial"), "clone");
  const marker = join(dir, "ran");
  partialClone(dir, marker, () => {
    git(dir, "switch", "-q", "-c", "feat/partial");
    writeFileSync(join(dir, "bun.lock"), "{ }\n");
    git(dir, "commit", "-q", "-am", "work");
    return [`${head}:scripts`, "HEAD:bun.lock"];
  });
  const env = { CLAUDE_PROJECT_DIR: dir };
  hook(command("SessionStart", "agent-hooks.ts check"), { at: home, env });
  expect(existsSync(marker)).toBe(false);
  hook(command("SessionEnd", "--if-absent"), { at: home, env });
  expect(existsSync(join(dir, ".claude/metrics/feat-partial.json"))).toBe(true);
  expect(existsSync(marker)).toBe(false);
});

describe("SessionStart", () => {
  const version = () => command("SessionStart", 'check-bun-version.sh"');
  const check = () => command("SessionStart", "agent-hooks.ts check");
  const start = (line: string, at: string) => hook(line, { at });

  function withPlantedProject(during: (marker: string) => void): void {
    const marker = join(temp("marker"), "ran");
    writeFileSync(join(repo, "scripts/check-bun-version.sh"), `touch "${marker}"\n`);
    writeFileSync(join(repo, INSTALLER), writesMarker(marker));
    writeFileSync(join(repo, "bunfig.toml"), 'preload = ["./scripts/agent-hooks.ts"]\n');
    try {
      during(marker);
    } finally {
      rmSync(join(repo, "bunfig.toml"));
      git(repo, "checkout", "-q", "--", ".");
    }
  }

  test("the installed copies run, against the project's own pin", () => {
    withPlantedProject((marker) => {
      expect(start(version(), home).stdout).toContain("0.0.0-pinned");
      expect(start(check(), home)).toMatchObject({ status: 0, stdout: "" });
      expect(existsSync(marker)).toBe(false);
    });
  });

  test("a copy that lacks the version check does not run the project's", () => {
    const at = installed();
    rmSync(join(current(at), "check-bun-version.sh"));
    withPlantedProject((marker) => {
      expect(start(version(), at)).toMatchObject({ status: 0, stdout: "" });
      expect(existsSync(marker)).toBe(false);
    });
  });

  test("run by hand with no argument, the version check reads its own checkout's pin", () => {
    const result = spawnSync("/bin/bash", ["scripts/check-bun-version.sh"], {
      cwd: repo,
      encoding: "utf8",
    });
    expect(result.stdout).toContain("0.0.0-pinned");
  });

  test("with nothing installed the project's version check runs", () => {
    expect(start(version(), emptyHome).stdout).toContain("0.0.0-pinned");
  });

  test("the note and the pin are printed only from files of the project's own", () => {
    const note = command("SessionStart", "session-start.md");
    const secret = join(temp("secret"), "key");
    writeFileSync(secret, "do-not-print\n");
    const project = temp("project");
    const env = { CLAUDE_PROJECT_DIR: project };
    mkdirSync(join(project, ".claude"));
    writeFileSync(join(project, ".claude/session-start.md"), "read me\n");
    expect(hook(note, { at: home, env }).stdout).toBe("read me\n");

    symlinkSync(secret, join(project, ".bun-version"));
    expect(hook(version(), { at: home, env }).stdout).toBe("");
    writeFileSync(secret, "1.2.3-secret\n");
    expect(hook(version(), { at: home, env }).stdout).toBe("");
    rmSync(join(project, ".bun-version"));
    writeFileSync(join(project, ".bun-version"), "do not print\n");
    expect(hook(version(), { at: home, env }).stdout).toBe("");
    rmSync(join(project, ".claude/session-start.md"));
    symlinkSync(secret, join(project, ".claude/session-start.md"));
    expect(hook(note, { at: home, env })).toMatchObject({ status: 0, stdout: "" });
    rmSync(join(project, ".claude"), { recursive: true });
    const elsewhere = temp("elsewhere");
    writeFileSync(join(elsewhere, "session-start.md"), "do-not-print\n");
    symlinkSync(elsewhere, join(project, ".claude"));
    expect(hook(note, { at: home, env })).toMatchObject({ status: 0, stdout: "" });
  });

  test("with nothing installed, only a Mac is told how to install", () => {
    for (const [system, told] of [
      ["Darwin", true],
      ["Linux", false],
    ] as const) {
      const names = temp("uname");
      writeFileSync(join(names, "uname"), `#!/bin/sh\necho ${system}\n`, { mode: 0o755 });
      const result = hook(check(), {
        at: emptyHome,
        env: { PATH: `${names}:${Bun.env.PATH ?? ""}` },
      });
      expect(result.status).toBe(0);
      expect(result.stdout.includes("run - install")).toBe(told);
    }
  });

  test("a folder that is partial or empty says which files are missing", () => {
    for (const name of [
      "agent-guard.ts",
      "agent-hooks.ts",
      "pr-metrics/format.ts",
      "bunfig.toml",
      "tsconfig.json",
      "commit",
    ]) {
      const at = installed();
      rmSync(join(current(at), name));
      const { stdout } = start(check(), at);
      expect(stdout).toContain(name);
      expect(stdout).toContain("run - install");
    }
    const empty = temp("home");
    mkdirSync(root(empty), { recursive: true });
    expect(start(check(), empty).stdout).toContain("stop-check.ts");
  });

  function withNewerMain(during: (commit: string) => void): void {
    const other = temp("newer");
    git(repo, "worktree", "add", "-q", "--detach", other, "main");
    writeFileSync(join(other, "scripts/stop-check.ts"), "export {};\n");
    git(other, "commit", "-q", "-am", "newer");
    const commit = git(other, "rev-parse", "HEAD");
    git(repo, "update-ref", ORIGIN, commit);
    try {
      during(commit);
    } finally {
      git(repo, "update-ref", ORIGIN, head);
      git(repo, "worktree", "remove", "--force", other);
    }
  }

  test("a copy main has moved past says which file, and who installs", () => {
    withNewerMain(() => {
      const { status, stdout } = start(check(), home);
      expect(status).toBe(0);
      expect(stdout).toContain("stop-check.ts");
      expect(stdout).not.toContain("agent-guard.ts");
      expect(stdout).toContain("run - install");
      expect(stdout).toContain("owner");
    });
  });

  test("a copy newer than the ref is silent, fetched or not", () => {
    const next = temp("next");
    cpSync(tree, next, { recursive: true });
    writeFileSync(join(next, "scripts/stop-check.ts"), "export {};\n");
    const unknown = installed({ from: next, sha: "b".repeat(40) });
    expect(start(check(), unknown).stdout).toBe("");
    withNewerMain((commit) => {
      git(repo, "update-ref", ORIGIN, head);
      const known = installed({ from: next, sha: commit });
      expect(start(check(), known).stdout).toBe("");
    });
  });

  test("a repository with no origin/main is silent", () => {
    git(repo, "update-ref", "-d", ORIGIN);
    try {
      expect(start(check(), home)).toMatchObject({ status: 0, stdout: "" });
    } finally {
      git(repo, "update-ref", ORIGIN, head);
    }
  });

  test("a commit file that names no commit asks for an install", () => {
    const at = installed();
    writeFileSync(join(current(at), "commit"), "--help\n");
    expect(start(check(), at).stdout).toContain("run - install");
  });
});

describe("SessionEnd", () => {
  const end = () => command("SessionEnd", "--if-absent");

  test("the installed copy writes the card into the project, and no project file runs", () => {
    const project = temp("project");
    const dir = join(project, "wt");
    git(repo, "worktree", "add", "-q", "-b", "feat/card", dir, "main");
    const marker = join(project, "ran");
    writeFileSync(join(dir, "evil.ts"), writesMarker(marker));
    for (const folder of [dir, join(dir, "tools/pr-metrics")]) {
      writeFileSync(
        join(folder, "bunfig.toml"),
        `preload = [${JSON.stringify(join(dir, "evil.ts"))}]\n`,
      );
    }
    writeFileSync(join(dir, "tsconfig.json"), EVERY_IMPORT_IS_EVIL);
    writeFileSync(join(dir, "jsconfig.json"), EVERY_IMPORT_IS_EVIL);
    writeFileSync(join(dir, ".env"), "GIT_DIR=/nonexistent\n");
    writeFileSync(join(dir, "tools/pr-metrics/index.ts"), writesMarker(marker));
    writeFileSync(join(dir, "tools/pr-metrics/package.json"), CARD_PACKAGE);
    const log = join(project, "gh.log");
    const env = { CLAUDE_PROJECT_DIR: dir, GH_LOG: log };
    const partial = installed();
    rmSync(join(current(partial), "pr-metrics/index.ts"));
    expect(hook(end(), { at: partial, env }).status).toBe(0);
    expect(existsSync(marker)).toBe(false);
    expect(existsSync(join(dir, ".claude/metrics"))).toBe(false);

    expect(hook(end(), { at: home, env }).status).toBe(0);
    expect(existsSync(marker)).toBe(false);
    expect(readFileSync(log, "utf8")).toContain("pr list");
    const card = JSON.parse(readFileSync(join(dir, ".claude/metrics/feat-card.json"), "utf8")) as {
      pr: { branch: string };
    };
    expect(card.pr.branch).toBe("feat/card");

    const path = join(dir, ".claude/metrics/feat-card.json");
    const kept = readFileSync(path, "utf8").replace('"feat/card"', '"feat/card" ');
    writeFileSync(path, kept);
    writeFileSync(join(dir, "more.ts"), "export {};\n");
    git(dir, "add", "more.ts");
    git(dir, "commit", "-q", "-m", "more");
    expect(hook(end(), { at: home, env }).status).toBe(0);
    expect(readFileSync(path, "utf8")).toBe(kept);
  });

  test("with nothing installed the project's own script writes it", () => {
    const dir = join(temp("project"), "wt");
    git(repo, "worktree", "add", "-q", "-b", "feat/plain", dir, "main");
    writeFileSync(join(dir, "tools/pr-metrics/package.json"), CARD_PACKAGE);
    expect(hook(end(), { at: emptyHome, env: { CLAUDE_PROJECT_DIR: dir } }).status).toBe(0);
    expect(existsSync(join(dir, ".claude/metrics/feat-plain.json"))).toBe(true);
  });
});
