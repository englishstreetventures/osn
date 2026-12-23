import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

/** The script under test. */
export const SCRIPT = new URL("../bootstrap-bare-root.ts", import.meta.url).pathname;

/** Run a command with no global git config and no real Claude accounts in reach. */
export async function run(
  command: string[],
  cwd: string,
  home = join(cwd, ".no-such-home"),
  configDir?: string,
): Promise<{ readonly exitCode: number; readonly stdout: string; readonly stderr: string }> {
  const proc = Bun.spawn(command, {
    cwd,
    stdout: "pipe",
    stderr: "pipe",
    env: {
      ...process.env,
      HOME: home,
      CLAUDE_CONFIG_DIR: configDir,
      GIT_CONFIG_GLOBAL: "/dev/null",
      GIT_CONFIG_SYSTEM: "/dev/null",
    },
  });
  const [stdout, stderr, exitCode] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
    proc.exited,
  ]);
  return { exitCode, stdout, stderr };
}

/** Run git and throw when it fails. */
export async function git(cwd: string, ...args: readonly string[]): Promise<void> {
  const { exitCode, stderr } = await run(["git", ...args], cwd);
  if (exitCode !== 0) throw new Error(`git ${args.join(" ")} failed: ${stderr}`);
}

/** Run git and return its trimmed output. */
export async function gitOutput(cwd: string, ...args: readonly string[]): Promise<string> {
  const { exitCode, stdout, stderr } = await run(["git", ...args], cwd);
  if (exitCode !== 0) throw new Error(`git ${args.join(" ")} failed: ${stderr}`);
  return stdout.trim();
}

/** Add an empty commit to origin and return its sha. */
export async function commitOnOrigin(origin: string): Promise<string> {
  await git(
    origin,
    "-c",
    "user.email=t@example.com",
    "-c",
    "user.name=T",
    "commit",
    "--allow-empty",
    "-m",
    "newer",
  );
  return gitOutput(origin, "rev-parse", "HEAD");
}

/** Write an account folder's settings.json and return its path. */
export async function writeAccount(
  home: string,
  account: string,
  pluginDirs: string,
): Promise<string> {
  const settings = join(home, account, "settings.json");
  await mkdir(join(home, account), { recursive: true });
  await writeFile(settings, JSON.stringify({ env: { CLAUDE_CODE_PLUGIN_DIRS: pluginDirs } }));
  return settings;
}

/** A repository with one commit on main. */
export async function seedOrigin(dir: string): Promise<string> {
  const origin = join(dir, "origin");
  await mkdir(origin, { recursive: true });
  await git(origin, "init", "--initial-branch=main", ".");
  await writeFile(join(origin, "README.md"), "seed\n");
  await git(origin, "add", "README.md");
  await git(origin, "-c", "user.email=t@example.com", "-c", "user.name=T", "commit", "-m", "seed");
  return origin;
}

/** A bare repository with a `main/` worktree inside it, removed afterwards. */
export async function withBareLayout(body: (root: string) => Promise<void>): Promise<void> {
  const dir = await mkdtemp(join(tmpdir(), "bootstrap-bare-root-cli-"));
  try {
    const origin = await seedOrigin(dir);
    const root = join(dir, "osn.git");
    await git(dir, "clone", "--bare", origin, root);
    await git(root, "worktree", "add", join(root, "main"), "main");
    await mkdir(join(root, "main", ".claude", "skills", "new-feat"), { recursive: true });
    await writeFile(join(root, "main", ".claude", "skills", "new-feat", "SKILL.md"), "real skill");
    await body(root);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
