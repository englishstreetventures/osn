import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { ScriptKind, type CallExpression, type Expression, type Node } from "typescript/ast";
import {
  isCallExpression,
  isIdentifier,
  isImportSpecifier,
  isPropertyAccessExpression,
  isStringLiteralLikeNode,
} from "typescript/ast/is";
import { API } from "typescript/async";

const SRC_DIR = join(import.meta.dir, "../../src");

const TIER_GATE = "weddingTier";
const ROLE_GATES: ReadonlySet<string> = new Set([
  "weddingMember",
  "weddingEditor",
  "weddingOwner",
  "weddingRunSheet",
]);
const PAID_TIERS: ReadonlySet<string> = new Set(["gold", "crimson"]);
const GATE_NAMES: ReadonlySet<string> = new Set([TIER_GATE, ...ROLE_GATES]);

type Scan = { problems: string[]; pairs: number };

const api = new API({ cwd: SRC_DIR });
afterAll(() => api.close());

function calleeName(call: CallExpression): string | undefined {
  const callee = call.expression;
  if (isIdentifier(callee)) return callee.text;
  if (isPropertyAccessExpression(callee)) return callee.name.text;
  return undefined;
}

function useReceiver(call: Node): Expression | undefined {
  if (!isCallExpression(call)) return undefined;
  const callee = call.expression;
  if (!isPropertyAccessExpression(callee) || callee.name.text !== "use") return undefined;
  return callee.expression;
}

function mountedGate(call: Node): CallExpression | undefined {
  if (!useReceiver(call) || !isCallExpression(call) || call.arguments.length !== 1) {
    return undefined;
  }
  const [arg] = call.arguments;
  return arg && isCallExpression(arg) ? arg : undefined;
}

function enclosingUse(gate: CallExpression): CallExpression | undefined {
  const parent = gate.parent;
  return isCallExpression(parent) && mountedGate(parent) === gate ? parent : undefined;
}

async function checkSource(fileName: string, text: string): Promise<Scan> {
  await using retained = await api.createSourceFile(`/scan/${fileName}`, text, {
    scriptKind: ScriptKind.TS,
  });
  const source = retained.sourceFile;
  const problems: string[] = [];
  let pairs = 0;
  const at = (node: Node) =>
    `${fileName}:${source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1}`;

  function checkTierGate(gate: CallExpression) {
    const arg = gate.arguments[1];
    if (!arg || !isStringLiteralLikeNode(arg) || !PAID_TIERS.has(arg.text)) {
      problems.push(`${at(gate)}: weddingTier needs a string-literal "gold" or "crimson"`);
      return;
    }
    const tier = arg.text;
    const use = enclosingUse(gate);
    if (!use) {
      problems.push(`${at(gate)}: weddingTier(db, "${tier}") must be mounted inline in .use()`);
      return;
    }
    const before = useReceiver(use);
    const roleGate = before && mountedGate(before);
    const roleName = roleGate && calleeName(roleGate);
    if (!roleGate || !roleName || !ROLE_GATES.has(roleName)) {
      problems.push(
        `${at(gate)}: weddingTier(db, "${tier}") must sit directly after ` +
          `weddingMember, weddingEditor, weddingOwner or weddingRunSheet`,
      );
      return;
    }
    pairs++;
  }

  function visit(node: Node) {
    if (isImportSpecifier(node) && node.propertyName) {
      const imported = node.propertyName.text;
      if (GATE_NAMES.has(imported)) {
        problems.push(`${at(node)}: ${imported} is imported under another name`);
      }
    }
    if (isCallExpression(node) && calleeName(node) === TIER_GATE) checkTierGate(node);
    node.forEachChild(visit);
  }
  visit(source);

  return { problems, pairs };
}

function route(chain: string, imports = "") {
  return `${imports}
export const routes = (db: Db) =>
  new Elysia({ prefix: "/api/organiser" }).group("/weddings/:weddingId", (group) =>
    group
      ${chain}
      .get("/thing", () => ({ ok: true })),
  );
`;
}

describe("the pairing checker", () => {
  it("accepts a tier gate directly after each role gate", async () => {
    for (const gate of ROLE_GATES) {
      for (const tier of PAID_TIERS) {
        const scan = await checkSource(
          "ok.ts",
          route(`.use(${gate}(db))
      .use(weddingTier(db, "${tier}"))
      .use(rateLimitMiddlewareByUser(limiter))`),
        );
        expect(scan).toEqual({ problems: [], pairs: 1 });
      }
    }
  });

  it("accepts a comment between the two gates", async () => {
    const scan = await checkSource(
      "ok.ts",
      route(`.use(weddingEditor(db))
      // Gate order: role (403) then tier (402).
      .use(weddingTier(db, "gold"))`),
    );
    expect(scan).toEqual({ problems: [], pairs: 1 });
  });

  it("ignores a role gate with no tier gate", async () => {
    expect(await checkSource("ok.ts", route(`.use(weddingMember(db))`))).toEqual({
      problems: [],
      pairs: 0,
    });
  });

  it("follows a namespace import like a named one", async () => {
    const scan = await checkSource(
      "ok.ts",
      route(`.use(gates.weddingOwner(db))
      .use(gates.weddingTier(db, "gold"))`),
    );
    expect(scan).toEqual({ problems: [], pairs: 1 });
  });

  const failures: Record<string, { source: string; reports: string[] }> = {
    "a gate that reads no tier": {
      source: route(`.use(osnAuth(opts))
      .use(weddingTier(db, "gold"))`),
      reports: ["must sit directly after"],
    },
    "another plugin between the two": {
      source: route(`.use(weddingMember(db))
      .use(rateLimitMiddlewareByUser(limiter))
      .use(weddingTier(db, "crimson"))`),
      reports: ["must sit directly after"],
    },
    "the tier gate first": {
      source: route(`.use(weddingTier(db, "gold"))
      .use(weddingMember(db))`),
      reports: ["must sit directly after"],
    },
    "a tier that is not a literal": {
      source: route(`.use(weddingMember(db))
      .use(weddingTier(db, tier))`),
      reports: ['needs a string-literal "gold" or "crimson"'],
    },
    "the free tier": {
      source: route(`.use(weddingMember(db))
      .use(weddingTier(db, "ivory"))`),
      reports: ['needs a string-literal "gold" or "crimson"'],
    },
    "a legacy entitlement key": {
      source: route(`.use(weddingMember(db))
      .use(weddingTier(db, "vendors"))`),
      reports: ['needs a string-literal "gold" or "crimson"'],
    },
    "a gate built outside the chain": {
      source: route(`.use(gate)`, `const gate = weddingTier(db, "gold");`),
      reports: ["must be mounted inline"],
    },
    "an aliased import": {
      source: route(
        `.use(weddingMember(db))
      .use(paid(db, "gold"))`,
        `import { weddingTier as paid } from "../middleware/wedding-tier";`,
      ),
      reports: ["imported under another name"],
    },
  };

  for (const [shape, { source, reports }] of Object.entries(failures)) {
    it(`reports ${shape}`, async () => {
      const { problems } = await checkSource("bad.ts", source);
      expect(problems).toHaveLength(reports.length);
      for (const fragment of reports) {
        expect(problems.some((problem) => problem.includes(fragment))).toBe(true);
      }
    });
  }
});

describe("weddingTier mounts in cire/api/src", () => {
  const files = readdirSync(SRC_DIR, { recursive: true, encoding: "utf8" }).filter((path) =>
    path.endsWith(".ts"),
  );
  let scans: ({ path: string } & Scan)[] = [];
  beforeAll(async () => {
    scans = await Promise.all(
      files.map(async (path) => {
        const { problems, pairs } = await checkSource(
          path,
          readFileSync(join(SRC_DIR, path), "utf8"),
        );
        return { path, problems, pairs };
      }),
    );
  });

  it("each sits directly behind a role gate and names a paid tier", () => {
    expect(scans.flatMap((scan) => scan.problems)).toEqual([]);
  });

  it("are the ones this test knows about", () => {
    const inventory = Object.fromEntries(
      scans.filter((scan) => scan.pairs > 0).map((scan) => [scan.path, scan.pairs]),
    );
    expect(inventory).toEqual({
      "routes/budget.ts": 3,
      "routes/organiser-enquiries.ts": 3,
      "routes/registry-stripe-oauth.ts": 1,
      "routes/registry-stripe.ts": 1,
      "routes/registry.ts": 6,
      "routes/rsvp-questions.ts": 1,
      "routes/run-sheet.ts": 1,
      "routes/seating.ts": 3,
      "routes/tasks.ts": 2,
      "routes/vendor-directory.ts": 2,
      "routes/vendors.ts": 2,
    });
  });
});
