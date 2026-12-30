import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

export const SCRIPT = new URL("../index.ts", import.meta.url).pathname;
export const REPO = "englishstreetventures/osn";
export const MINUTE = 60_000;
export const HOUR = 60 * MINUTE;
export const NOW = Date.parse("2026-12-23T12:00:00Z");

const GH = `
import { appendFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";
const fix = JSON.parse(readFileSync(process.env.STUBS + "/gh.json", "utf8"));
const args = process.argv.slice(2);
appendFileSync(process.env.STUBS + "/gh.log", args.join(" ") + "\\n");
if (fix.down) { console.error("gh: HTTP 401"); process.exit(1); }
const path = args.find((a) => a.startsWith("repos/"));
const url = new URL("https://x/" + path);
const out = (v) => console.log(JSON.stringify(v));
if (fix.refuse && url.pathname.includes(fix.refuse)) { console.error("HTTP 502"); process.exit(1); }
if (url.pathname.endsWith("/commits/main")) {
  out({ sha: "c".repeat(40) });
} else if (url.pathname.endsWith("/contents/tools/merge-desk/package.json")) {
  out({ version: "1.0.0" });
} else if (url.pathname.endsWith("/contents/tools/merge-desk/index.ts")) {
  if (!fix.script) { console.error("HTTP 404"); process.exit(1); }
  if (args.includes("-H")) process.stdout.write(fix.script);
  else out({ sha: fix.scriptSha });
} else if (url.pathname.includes("/contents/scripts/")) {
  out({ sha: "e69de29bb2d1d6434b8b29ae775ad8c2e48c5391" });
} else if (url.pathname.includes("/actions/workflows/")) {
  out({ workflow_runs: [] });
} else if (url.pathname.includes("/compare/main...")) {
  const sha = url.pathname.split("...")[1];
  if (fix.unknown.includes(sha)) { console.error("gh: Not Found (HTTP 404)"); process.exit(1); }
  const main = Bun.spawnSync(["git", "-C", process.env.MERGE_DESK_BARE + "/main", "rev-parse", "HEAD"]).stdout.toString().trim();
  out({ status: sha === main || fix.onMain.includes(sha) ? "behind" : "diverged" });
} else if (url.pathname.includes("/git/trees/")) {
  out({ truncated: false, tree: [] });
} else if (args.includes("PATCH")) {
  if (existsSync(process.env.STUBS + "/on-patch")) {
    const { path, text } = JSON.parse(readFileSync(process.env.STUBS + "/on-patch", "utf8"));
    writeFileSync(path, text);
  }
  if (fix.refusePatch) { console.error("HTTP 403"); process.exit(1); }
  out({});
} else if (/\\/commits\\/[0-9a-f]{40}\\/pulls$/.test(url.pathname)) {
  const sha = url.pathname.split("/").at(-2);
  if (fix.unknown.includes(sha)) { console.error("gh: No commit found for SHA: " + sha + " (HTTP 422)"); process.exit(1); }
  out(fix.holding[sha] ?? []);
} else if (url.pathname.endsWith("/pulls")) {
  const head = url.searchParams.get("head");
  const page = Number(url.searchParams.get("page") ?? 1);
  const branch = head?.split(":")[1];
  const wanted = (p) => url.searchParams.get("state") !== "open" || p.merged_at === null;
  out(page > 1 ? [] : fix.pulls.filter((p) => wanted(p) && (head ? !branch || p.head.ref === branch : !p.unlisted)));
} else if (fix.api[url.pathname.slice(1)]) out(fix.api[url.pathname.slice(1)]);
else { console.error("HTTP 404 " + path); process.exit(1); }
`;

const CLAUDE = `
import { appendFileSync, copyFileSync, existsSync } from "node:fs";
const args = process.argv.slice(2);
const account = (process.env.CLAUDE_CONFIG_DIR ?? "none").split("/").at(-1);
appendFileSync(process.env.STUBS + "/claude.log", account + " " + args.join(" ") + "\\n");
if (args[0] === "stop" && existsSync(process.env.STUBS + "/refuse-stop")) process.exit(1);
if (args[0] !== "stop") copyFileSync(process.env.HOME + "/Library/Application Support/osn-merge-desk/state.json", process.env.STUBS + "/state-at-wake.json");
if (args[0] !== "stop" && existsSync(process.env.STUBS + "/refuse-resume")) process.exit(1);
if (args[0] !== "stop") console.log("backgrounded · abc");
`;

export const LSOF = `#!/bin/sh
echo lsof "$@" >> "$STUBS/lsof.log"
[ -e "$STUBS/lsof-fails" ] && exit 1
[ -e "$STUBS/lsof-blind" ] || printf 'p${process.pid}\\nfcwd\\nn/\\n'
[ -e "$STUBS/lsof.txt" ] && cat "$STUBS/lsof.txt"
[ -e "$STUBS/on-lsof" ] && sh "$STUBS/on-lsof"
exit 0
`;
const PS = '#!/bin/sh\n[ -e "$STUBS/ps.txt" ] && cat "$STUBS/ps.txt" && exit 0\nexit 1\n';

const roots: string[] = [];

export function removeDesks(): void {
  for (const root of roots.splice(0)) {
    Bun.spawnSync(["chmod", "-R", "u+rwx", root], { stderr: "ignore" });
    rmSync(root, { recursive: true, force: true });
  }
}

const GIT_ENV: Record<string, string> = {
  PATH: Bun.env.PATH ?? "",
  GIT_CONFIG_GLOBAL: "/dev/null",
  GIT_CONFIG_NOSYSTEM: "1",
  GIT_AUTHOR_NAME: "t",
  GIT_AUTHOR_EMAIL: "t@example.com",
  GIT_COMMITTER_NAME: "t",
  GIT_COMMITTER_EMAIL: "t@example.com",
  GIT_AUTHOR_DATE: "2026-12-10T12:00:00Z",
  GIT_COMMITTER_DATE: "2026-12-10T12:00:00Z",
};

export const git = (cwd: string, ...args: readonly string[]) => gitAt({}, cwd, ...args);

export function gitAt(
  env: Readonly<Record<string, string>>,
  cwd: string,
  ...args: readonly string[]
): string {
  const r = Bun.spawnSync(["git", ...args], {
    cwd,
    env: { ...GIT_ENV, ...env },
    stdout: "pipe",
    stderr: "pipe",
  });
  if (r.exitCode !== 0) throw new Error(`git ${args.join(" ")}: ${r.stderr.toString()}`);
  return r.stdout.toString().trim();
}

let template = "";

export function buildTemplate(): void {
  template = realpathSync(mkdtempSync(join(tmpdir(), "merge-desk-template-")));
  const bin = join(template, "bin");
  mkdirSync(bin);
  for (const [name, body] of [
    ["gh", GH],
    ["claude", CLAUDE],
  ] as const) {
    writeFileSync(join(bin, `${name}.ts`), body);
    writeFileSync(
      join(bin, name),
      `#!/bin/sh\nexec "${process.execPath}" "${bin}/${name}.ts" "$@"\n`,
      { mode: 0o755 },
    );
  }
  writeFileSync(join(bin, "lsof"), LSOF, { mode: 0o755 });
  writeFileSync(join(bin, "ps"), PS, { mode: 0o755 });
  for (const name of ["osascript", "launchctl"])
    writeFileSync(join(bin, name), `#!/bin/sh\nprintf '%s\\n' "$*" >> "$STUBS/${name}.log"\n`, {
      mode: 0o755,
    });

  const origin = join(template, "origin.git");
  const seed = join(template, "seed");
  const bare = join(template, "osn.git");
  git(template, "init", "-q", "--bare", "-b", "main", origin);
  git(template, "clone", "-q", origin, seed);
  writeFileSync(join(seed, ".gitignore"), "/*.md\nscratch/\n");
  git(seed, "add", "-A");
  git(seed, "commit", "-q", "-m", "base");
  git(seed, "push", "-q", "origin", "HEAD:main");
  git(template, "clone", "-q", "--bare", origin, bare);
  git(bare, "fetch", "-q", "origin", "+refs/heads/main:refs/remotes/origin/main");
  git(seed, "checkout", "-q", "--detach");
  mkdirSync(join(seed, "scripts"));
  for (const name of ["agent-guard", "stop-check"])
    writeFileSync(join(seed, `scripts/${name}.ts`), "");
  git(seed, "add", ".");
  git(seed, "commit", "-q", "-m", "hooks");
  git(seed, "push", "-q", "-f", bare, "HEAD:refs/remotes/origin/main");
}

export const removeTemplate = () => rmSync(template, { recursive: true, force: true });

export const toolUse = (command: string, at: number, cwd = "/") =>
  `${JSON.stringify({ type: "assistant", cwd, timestamp: new Date(at).toISOString(), message: { content: [{ type: "tool_use", input: { command } }] } })}\n`;

export interface PullOptions {
  readonly mergedAgo?: number | null;
  readonly base?: string;
  readonly body?: string;
  readonly repo?: string;
  readonly unlisted?: boolean;
  readonly author?: string;
  readonly ref?: string;
  readonly updatedAgo?: number;
  readonly sha?: string;
}

export type Edit = (value: Record<string, unknown>) => void;

export interface SessionOptions {
  readonly idleFor: number;
  readonly status?: string;
  readonly live?: boolean;
  readonly opened?: number;
  readonly cwd?: string;
  readonly toolCall?: string;
  readonly usedAgo?: number;
  readonly worktree?: string;
  readonly needs?: string;
  readonly tasks?: number;
  readonly watched?: boolean;
  readonly selfWake?: boolean;
  readonly account?: string;
  readonly outcome?: string;
}

export function desk() {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "merge-desk-")));
  roots.push(root);
  const bare = join(root, "osn.git");
  const home = join(root, "home");
  const stubs = join(root, "stubs");
  for (const dir of [stubs, join(home, ".claude/sessions"), join(home, ".claude/jobs")])
    mkdirSync(dir, { recursive: true });
  const seed = join(root, "seed");
  for (const name of ["osn.git", "origin.git", "seed"])
    cpSync(join(template, name), join(root, name), { recursive: true });
  git(bare, "remote", "set-url", "origin", join(root, "origin.git"));
  git(seed, "remote", "set-url", "origin", join(root, "origin.git"));
  git(bare, "worktree", "add", "-q", join(bare, "main"), "main");

  const pulls: unknown[] = [];
  const api: Record<string, unknown> = {};
  let down = false;
  let refusePatch = false;
  let refuse = "";
  let script = "";
  let scriptSha = "";
  const onMain: string[] = [];
  const unknown: string[] = [];
  const holding: Record<string, unknown[]> = {};
  const app = join(home, "Library/Application Support/osn-merge-desk");
  let jobs = 0;

  const read = (path: string) => (existsSync(path) ? readFileSync(path, "utf8") : "");
  const writeGh = () =>
    writeFileSync(
      join(stubs, "gh.json"),
      JSON.stringify({
        pulls,
        api,
        down,
        refusePatch,
        refuse,
        onMain,
        unknown,
        holding,
        script,
        scriptSha,
      }),
    );
  writeGh();
  const world = (later: number) => ({
    ...GIT_ENV,
    PATH: `${join(stubs, "bin")}:${join(template, "bin")}:${Bun.env.PATH}`,
    HOME: home,
    TMPDIR: tmpdir(),
    STUBS: stubs,
    MERGE_DESK_BARE: bare,
    MERGE_DESK_MIRROR: join(root, "origin.git"),
    MERGE_DESK_NOW: String(NOW + later),
  });
  const self = {
    root,
    bare,
    home,
    stubs,
    seed,
    api,
    dir: (name: string) => join(bare, name),
    outside: (name: string) => join(root, "osn", name),
    setDown: (value: boolean) => void (down = value),
    app,
    onMain,
    unknown,
    holding,
    refusePatch: () => void (refusePatch = true),
    refuse: (path: string) => void (refuse = path),
    script: (text: string, sha: string) => {
      script = text;
      scriptSha = sha;
      writeGh();
    },
    worktree(name: string, path = join(bare, name), branch = name): string {
      git(bare, "worktree", "add", "-q", path, "-b", `feat/${branch}`, "main");
      writeFileSync(join(path, `${name}.txt`), "work\n");
      git(path, "add", "-A");
      git(path, "commit", "-q", "-m", name);
      writeFileSync(join(path, "NEW-FEAT.md"), `notes for ${name}\n`);
      return git(path, "rev-parse", "HEAD");
    },
    pull(number: number, name: string, sha: string, o: PullOptions = {}) {
      const ago = o.mergedAgo === undefined ? 10 * MINUTE : o.mergedAgo;
      const at = new Date(NOW - (ago ?? 0)).toISOString();
      pulls.push({
        number,
        body: o.body ?? "",
        updated_at: o.updatedAgo === undefined ? at : new Date(NOW - o.updatedAgo).toISOString(),
        merged_at: ago === null ? null : at,
        merge_commit_sha: o.sha ?? "f".repeat(40),
        author_association: o.author ?? "MEMBER",
        head: { ref: o.ref ?? `feat/${name}`, sha, repo: { full_name: o.repo ?? REPO } },
        base: { ref: o.base ?? "main" },
        unlisted: o.unlisted,
      });
    },
    issue(repo: string, number: number, value: object, events: readonly [string, number][] = []) {
      api[`repos/${repo}/issues/${number}`] = { number, state: "open", ...value };
      api[`repos/${repo}/issues/${number}/events`] = events.map(([event, ago]) => ({
        event,
        created_at: new Date(NOW - ago).toISOString(),
      }));
    },
    session(o: SessionOptions): string {
      jobs += 1;
      const id = `job${jobs}`;
      const account = join(home, o.account ?? ".claude");
      const at = NOW - o.idleFor;
      const transcript = join(account, "projects/p", `${id}-sid.jsonl`);
      for (const dir of [dirname(transcript), join(account, "sessions"), join(account, "jobs", id)])
        mkdirSync(dir, { recursive: true });
      writeFileSync(
        transcript,
        o.toolCall === undefined
          ? `${JSON.stringify({ type: "user", message: { content: `see ${bare}/one` } })}\n`
          : toolUse(o.toolCall, NOW - (o.usedAgo ?? o.idleFor), o.cwd ?? join(bare, "main")),
      );
      utimesSync(transcript, at / 1000, at / 1000);
      writeFileSync(
        join(account, "jobs", id, "state.json"),
        JSON.stringify({
          state: o.outcome ?? "done",
          sessionId: `${id}-sid`,
          cwd: o.cwd ?? join(bare, "main"),
          ...(o.worktree ? { worktreePath: o.worktree } : {}),
          ...(o.needs ? { needs: o.needs } : {}),
          updatedAt: new Date(at).toISOString(),
          linkScanPath: transcript,
          inFlight: { tasks: o.tasks ?? 0 },
          ...(o.selfWake ? { selfWake: true } : {}),
          children:
            o.opened === undefined
              ? null
              : [
                  {
                    id: String(o.opened),
                    kind: "pr",
                    href: `https://github.com/${REPO}/pull/${o.opened}`,
                  },
                ],
        }),
      );
      if (o.live !== false)
        writeFileSync(
          join(account, "sessions", `${id}.json`),
          JSON.stringify({
            pid: process.pid,
            sessionId: `${id}-sid`,
            jobId: id,
            kind: "bg",
            cwd: o.cwd ?? join(bare, "main"),
            status: o.status ?? "idle",
            updatedAt: at,
            ...(o.watched ? {} : { unwatched: true }),
          }),
        );
      return id;
    },
    tick(later = 0, ...flags: readonly string[]): string {
      writeGh();
      return self.run(["tick", ...flags], later);
    },
    sweep: () => JSON.parse(readFileSync(join(app, "state.json"), "utf8")).sweep,
    sessionFile: (id: string) => join(home, ".claude/sessions", `${id}.json`),
    jobFile: (id: string) => join(home, ".claude/jobs", id, "state.json"),
    edit(path: string, change: Edit) {
      const value = JSON.parse(readFileSync(path, "utf8"));
      change(value);
      writeFileSync(path, JSON.stringify(value));
    },
    transcript: (id: string) => join(home, ".claude/projects/p", `${id}-sid.jsonl`),
    async pass(later = 0, env: Record<string, string> = {}, ...flags: readonly string[]) {
      writeGh();
      const r = Bun.spawn([process.execPath, SCRIPT, "tick", ...flags], {
        cwd: root,
        env: { ...world(later), ...env },
        stdout: "pipe",
        stderr: "pipe",
      });
      const [out, err, code] = await Promise.all([
        new Response(r.stdout).text(),
        new Response(r.stderr).text(),
        r.exited,
      ]);
      if (code !== 0) throw new Error(`exit ${code}: ${out}${err}`);
      return out + err;
    },
    tickWith: (path: string, later = 0) => self.run(["tick"], later, 0, path),
    run(args: readonly string[], later = 0, expected = 0, path = SCRIPT): string {
      const r = Bun.spawnSync([process.execPath, path, ...args], {
        cwd: root,
        env: world(later),
        stdout: "pipe",
        stderr: "pipe",
      });
      const output = r.stdout.toString() + r.stderr.toString();
      if (r.exitCode !== expected) throw new Error(`exit ${r.exitCode}: ${output}`);
      return output;
    },
    log: (name: string) => read(join(stubs, `${name}.log`)),
    list: () => self.run(["status"]),
    branch: (name: string) =>
      Bun.spawnSync(["git", "rev-parse", "-q", "--verify", `refs/heads/feat/${name}`], {
        cwd: bare,
      }).exitCode === 0,
  };
  return self;
}

export type Desk = ReturnType<typeof desk>;

export function one(options: PullOptions = {}): Desk {
  const d = desk();
  d.pull(1, "one", d.worktree("one"), options);
  return d;
}
