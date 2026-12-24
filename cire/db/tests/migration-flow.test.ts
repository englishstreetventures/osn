import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";

import { Temporal } from "@shared/temporal";

import { checkOrders } from "../../../scripts/check-migration-orders";

const CIRE_DB = join(import.meta.dir, "..");
const REPO_ROOT = join(CIRE_DB, "..", "..");
const GENERATE = join(REPO_ROOT, "scripts", "db-generate.ts");
const SLOW = 300_000;
const FLOW = process.env.MIGRATION_FLOW === "1";

const flow: Record<string, unknown> = {};
let generateTmp: string;

const stable = (text: string): string =>
  text.replaceAll(/\d{14}_/g, "<stamp>_").replaceAll(/\/[^\s:]*migration-flow-[^/\s]+/g, "<repo>");

function workspace(packageDir: string, copy: readonly string[], config: string) {
  const repo = mkdtempSync(join(tmpdir(), "migration-flow-"));
  const relative = packageDir.slice(REPO_ROOT.length + 1);
  const pkg = join(repo, relative);
  mkdirSync(pkg, { recursive: true });
  for (const entry of copy) cpSync(join(packageDir, entry), join(pkg, entry), { recursive: true });
  writeFileSync(join(pkg, "drizzle.config.ts"), config);
  symlinkSync(join(packageDir, "node_modules"), join(pkg, "node_modules"));
  writeFileSync(join(repo, ".gitignore"), "node_modules\n");

  const git = (...args: string[]): string => {
    const result = Bun.spawnSync(
      [
        "git",
        "-c",
        "user.email=flow@test",
        "-c",
        "user.name=flow",
        "-c",
        "commit.gpgsign=false",
        ...args,
      ],
      { cwd: repo, stdout: "pipe", stderr: "pipe" },
    );
    if (result.exitCode !== 0)
      throw new Error(`git ${args.join(" ")}: ${result.stderr.toString()}`);
    return result.stdout.toString();
  };

  const generate = (name: string, extra: string[] = [], at = pkg) => {
    const result = Bun.spawnSync(
      [process.execPath, "run", GENERATE, at, "--name", name, ...extra],
      {
        cwd: at,
        stdin: "ignore",
        stdout: "pipe",
        stderr: "pipe",
        env: { ...process.env, TMPDIR: generateTmp },
      },
    );
    expect(readdirSync(generateTmp).filter((entry) => entry.startsWith("db-generate-"))).toEqual(
      [],
    );
    return {
      exitCode: result.exitCode ?? 1,
      output: `${result.stdout.toString()}${result.stderr.toString()}`,
    };
  };

  const commit = (message: string): string[] => {
    git("add", "-A");
    git("commit", "-q", "-m", message);
    return git("show", "--name-only", "--format=", "HEAD")
      .split("\n")
      .filter((path) => path.endsWith(".sql"))
      .map((path) => path.split("/").at(-1)!);
  };

  git("init", "-q", "-b", "main");
  commit("the chain as it is");
  return { repo, pkg, git, generate, commit };
}

type Workspace = ReturnType<typeof workspace>;

function addToTable(schemaPath: string, table: string, line: string): void {
  const schema = readFileSync(schemaPath, "utf8");
  const match = new RegExp(`sqliteTable\\(\\s*"${table}",\\s*\\{\\n`).exec(schema);
  if (!match) throw new Error(`no table ${table} in the schema`);
  const at = match.index + match[0].length;
  writeFileSync(schemaPath, `${schema.slice(0, at)}    ${line}\n${schema.slice(at)}`);
}

function addIndexTo(schemaPath: string, table: string, index: string): void {
  const schema = readFileSync(schemaPath, "utf8");
  const start = new RegExp(`sqliteTable\\(\\s*"${table}",`).exec(schema)?.index;
  if (start === undefined) throw new Error(`no table ${table} in the schema`);
  const open = schema.indexOf("(t) => [", start);
  if (open === -1) throw new Error(`table ${table} has no index list to add to`);
  const at = open + "(t) => [".length;
  writeFileSync(schemaPath, `${schema.slice(0, at)}\n    ${index},${schema.slice(at)}`);
}

let clock = Temporal.Instant.from("2099-01-01T00:00:00Z");
const nextSecond = (): string => {
  clock = clock.add({ seconds: 1 });
  return clock.toString();
};

beforeAll(() => {
  generateTmp = mkdtempSync(join(tmpdir(), "migration-flow-generate-"));
});

afterAll(() => {
  rmSync(generateTmp, { recursive: true, force: true });
  if (!FLOW) return;
  const out = join(REPO_ROOT, "e2e-artifacts", "migrations");
  mkdirSync(out, { recursive: true });
  writeFileSync(join(out, "flow.json"), `${JSON.stringify(flow, null, 2)}\n`);
});

describe.skipIf(!FLOW)("db:generate on cire, parallel branches and the merge-queue check", () => {
  let cire: Workspace;
  const schema = () => join(cire.pkg, "src", "schema.ts");
  const migrations = () => join(cire.pkg, "migrations");
  const generate = (name: string, extra: string[] = [], now = nextSecond()) =>
    cire.generate(name, ["--now", now, ...extra]);

  const branch = (name: string, change: () => void): string => {
    cire.git("checkout", "-q", "-b", name, "main");
    change();
    const made = generate(name);
    expect(made.exitCode).toBe(0);
    const files = cire.commit(name);
    expect(files).toHaveLength(1);
    cire.git("checkout", "-q", "main");
    return files[0]!;
  };

  beforeAll(() => {
    cire = workspace(
      CIRE_DB,
      ["src", "migrations"],
      'export default { dialect: "sqlite", schema: "./src/schema.ts", out: "./migrations" };\n',
    );
  });

  afterAll(() => {
    rmSync(cire.repo, { recursive: true, force: true });
  });

  test(
    "a branch generated first and merged last applies in both orders, and leaves nothing to generate",
    () => {
      const earlier = branch("flow_wedding_note", () =>
        addToTable(schema(), "weddings", 'flowNote: text("flow_note"),'),
      );
      const later = branch("flow_family_note", () =>
        addToTable(schema(), "families", 'flowNote: text("flow_note"),'),
      );

      cire.git("merge", "-q", "--no-edit", "flow_family_note");
      cire.git("merge", "-q", "--no-edit", "flow_wedding_note");
      expect(earlier < later).toBe(true);
      expect(checkOrders(migrations(), [earlier])).toEqual({ ok: true });

      const before = readdirSync(migrations());
      const settled = generate("settled");
      expect(settled.exitCode).toBe(1);
      expect(settled.output).toContain("no schema change");
      expect(readdirSync(migrations())).toEqual(before);
      flow.parallel = { files: [earlier, later].map(stable), ok: true };
    },
    SLOW,
  );

  test(
    "two branches whose indexes share a name fail the check, though each table is its own",
    () => {
      const guests = branch("flow_idx_guests", () =>
        addIndexTo(schema(), "guests", 'index("flow_shared_idx").on(t.familyId)'),
      );
      const families = branch("flow_idx_families", () =>
        addIndexTo(schema(), "families", 'index("flow_shared_idx").on(t.weddingId)'),
      );
      cire.git("merge", "-q", "--no-edit", "flow_idx_guests");
      cire.git("merge", "-q", "--no-edit", "flow_idx_families");
      const verdict = checkOrders(migrations(), [families]);
      expect(verdict.ok).toBe(false);
      expect(!verdict.ok && verdict.reason).toContain("flow_shared_idx");
      flow.indexNameClash = {
        files: [guests, families].map(stable),
        reason: !verdict.ok && stable(verdict.reason),
      };
      cire.git("reset", "-q", "--hard", "HEAD~2");
    },
    SLOW,
  );

  test(
    "two branches that add the same column fail the check, naming the file that cannot apply",
    () => {
      const asText = branch("flow_dup_text", () =>
        addToTable(schema(), "weddings", 'flowDup: text("flow_dup"),'),
      );
      const asNumber = branch("flow_dup_number", () =>
        addToTable(schema(), "weddings", 'flowDup: integer("flow_dup"),'),
      );
      cire.git("checkout", "-q", "flow_dup_text", "--", `cire/db/migrations/${asText}`);
      cire.git("checkout", "-q", "flow_dup_number", "--", `cire/db/migrations/${asNumber}`);
      const verdict = checkOrders(migrations(), [asNumber]);
      expect(verdict.ok).toBe(false);
      expect(!verdict.ok && verdict.reason).toContain("duplicate column name: flow_dup");
      flow.sameColumnClash = { reason: !verdict.ok && stable(verdict.reason) };
      cire.git("reset", "-q", "--hard", "HEAD");
    },
    SLOW,
  );

  test(
    "a possible rename is never guessed: without a terminal it exits 2, and --hints settles it",
    () => {
      const current = readFileSync(schema(), "utf8");
      writeFileSync(
        schema(),
        current.replace('flowNote: text("flow_note"),', 'flowRemark: text("flow_remark"),'),
      );
      const before = readdirSync(migrations());
      const asked = generate("flow_rename");
      expect(asked.exitCode).toBe(2);
      expect(asked.output).toContain("--hints");
      expect(readdirSync(migrations())).toEqual(before);

      const hints = JSON.stringify([
        {
          type: "rename",
          kind: "column",
          from: ["public", "weddings", "flow_note"],
          to: ["public", "weddings", "flow_remark"],
        },
      ]);
      const settled = generate("flow_rename", ["--hints", hints]);
      expect(settled.exitCode).toBe(0);
      const file = settled.output.trim().split("\n").at(-1)!;
      expect(readFileSync(join(cire.repo, file), "utf8")).toContain(
        "RENAME COLUMN `flow_note` TO `flow_remark`",
      );
      flow.rename = { withoutHints: asked.exitCode, withHints: settled.exitCode };
      cire.git("checkout", "-q", "--", ".");
      cire.git("clean", "-qfd");
    },
    SLOW,
  );

  test(
    "a second migration on one branch starts from the commit holding the first, and never overwrites it",
    () => {
      cire.git("checkout", "-q", "-b", "flow_two_steps", "main");
      addToTable(schema(), "weddings", 'flowStepOne: text("flow_step_one"),');
      const stepOneNow = nextSecond();
      expect(generate("flow_step_one", [], stepOneNow).exitCode).toBe(0);
      const [first] = cire.commit("step one");
      const path = join(migrations(), first!);
      const committed = readFileSync(path, "utf8");
      addToTable(schema(), "weddings", 'flowStepTwo: text("flow_step_two"),');
      const again = generate("flow_step_one", [], stepOneNow);
      expect(again.exitCode).toBe(1);
      expect(again.output).toContain(`${first} already exists; run again with a later --now`);
      expect(readFileSync(path, "utf8")).toBe(committed);
      const two = generate("flow_step_two");
      expect(two.exitCode).toBe(0);
      const file = two.output.trim().split("\n").at(-1)!;
      expect(readFileSync(join(cire.repo, file), "utf8")).toBe(
        "ALTER TABLE `weddings` ADD `flow_step_two` text;",
      );
      flow.twoSteps = { second: stable(file), sameSecond: again.exitCode };
      cire.commit("step two");
    },
    SLOW,
  );

  test(
    "a schema change committed before generating is found with --from, and refused without it",
    () => {
      addToTable(schema(), "families", 'flowCommitted: text("flow_committed"),');
      cire.commit("schema first, migration forgotten");
      const plain = generate("flow_committed");
      expect(plain.exitCode).toBe(1);
      expect(plain.output).toContain("--from");
      const fromBefore = generate("flow_committed", ["--from", "HEAD~1"]);
      expect(fromBefore.exitCode).toBe(0);
      const file = fromBefore.output.trim().split("\n").at(-1)!;
      expect(readFileSync(join(cire.repo, file), "utf8")).toBe(
        "ALTER TABLE `families` ADD `flow_committed` text;",
      );
      flow.from = { withoutFrom: plain.exitCode, withFrom: fromBefore.exitCode };
    },
    SLOW,
  );

  test(
    "an uncommitted migration in the directory stops the next one",
    () => {
      addToTable(schema(), "guests", 'flowStepThree: text("flow_step_three"),');
      const refused = generate("flow_step_three");
      expect(refused.exitCode).toBe(1);
      expect(refused.output).toContain("commit the migration already in");
      flow.uncommitted = { exitCode: refused.exitCode };
      cire.git("checkout", "-q", "-f", "main");
      cire.git("clean", "-qfd");
    },
    SLOW,
  );
});

describe.skipIf(!FLOW)("db:generate on a package reached through a symlink", () => {
  test(
    "writes the migration and names it from the repository root",
    () => {
      const cire = workspace(
        CIRE_DB,
        ["src", "migrations"],
        'export default { dialect: "sqlite", schema: "./src/schema.ts", out: "./migrations" };\n',
      );
      const link = `${cire.repo}-link`;
      symlinkSync(cire.repo, link);
      try {
        addToTable(
          join(cire.pkg, "src", "schema.ts"),
          "weddings",
          'flowLinked: text("flow_linked"),',
        );
        const stampNow = () =>
          `${Temporal.Now.instant().toString({ smallestUnit: "second" }).replace(/\D/g, "")}_flow_linked.sql`;
        const before = stampNow();
        const made = cire.generate("flow_linked", [], join(link, "cire", "db"));
        expect(made.exitCode).toBe(0);
        const file = made.output.trim().split("\n").at(-1)!;
        expect(basename(file) >= before).toBe(true);
        expect(basename(file) <= stampNow()).toBe(true);
        expect(file).toMatch(/^cire\/db\/migrations\/\d{14}_flow_linked\.sql$/);
        expect(readFileSync(join(cire.repo, file), "utf8")).toBe(
          "ALTER TABLE `weddings` ADD `flow_linked` text;",
        );
        flow.symlinked = { file: stable(file) };
      } finally {
        rmSync(link, { force: true });
        rmSync(cire.repo, { recursive: true, force: true });
      }
    },
    SLOW,
  );
});

describe.skipIf(!FLOW)(
  "db:generate on osn's layout: drizzle/ and a schema split across files",
  () => {
    test(
      "writes one ALTER into drizzle/ for a new column, and refuses when nothing changed",
      () => {
        const osnDb = join(REPO_ROOT, "osn", "db");
        const osn = workspace(
          osnDb,
          ["src", "drizzle"],
          'export default { dialect: "sqlite", schema: "./src/schema/index.ts", out: "./drizzle" };\n',
        );
        try {
          const unchanged = osn.generate("nothing");
          expect(unchanged.exitCode).toBe(1);
          expect(unchanged.output).toContain("no schema change");

          addToTable(
            join(osn.pkg, "src", "schema", "index.ts"),
            "accounts",
            'flowProbe: text("flow_probe"),',
          );
          const made = osn.generate("flow_probe");
          expect(made.exitCode).toBe(0);
          const file = made.output.trim().split("\n").at(-1)!;
          expect(file).toMatch(/^osn\/db\/drizzle\/\d{14}_flow_probe\.sql$/);
          expect(readFileSync(join(osn.repo, file), "utf8")).toBe(
            "ALTER TABLE `accounts` ADD `flow_probe` text;",
          );
          flow.osnLayout = { file: stable(file) };
        } finally {
          rmSync(osn.repo, { recursive: true, force: true });
        }
      },
      SLOW,
    );
  },
);
