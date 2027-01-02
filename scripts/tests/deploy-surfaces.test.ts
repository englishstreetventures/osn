import { describe, expect, test } from "bun:test";

import {
  changesContent,
  deployReason,
  devDecisions,
  devStackDecisions,
  isSurfaceKey,
  PRODUCTION_STACKS,
  PRODUCTION_SURFACES,
  sharedPath,
  stack,
  stackDeployed,
  type StackKey,
  STACKS,
  surface,
  SURFACES,
  WORKFLOW_FILE,
  type SurfaceKey,
} from "../deploy-surfaces";

function redeployed(files: readonly string[], tier: "dev" | "production"): SurfaceKey[] {
  const surfaces = tier === "production" ? PRODUCTION_SURFACES : SURFACES;
  return surfaces.filter((s) => deployReason(s, files, tier) !== undefined).map((s) => s.key);
}

function stacksDeployed(files: readonly string[]): StackKey[] {
  return devStackDecisions(devDecisions({ event: "push", files }), files, "push")
    .filter((d) => d.deploy)
    .map((d) => d.key);
}

const ALL = SURFACES.map((s) => s.key);
const PRODUCTION = PRODUCTION_SURFACES.map((s) => s.key);
const EVERY_STACK: StackKey[] = ["musubi", "cire", "zap", "pulse"];

describe("the surface map", () => {
  test("names thirteen surfaces, one key each, each in its product's stack", () => {
    expect(Object.fromEntries(SURFACES.map((s) => [s.key, s.stack]))).toEqual({
      cire_api: "cire",
      cire_invites: "cire",
      cire_billing: "cire",
      cire_host: "cire",
      cire_vendor: "cire",
      cire_landing: "cire",
      osn_api: "musubi",
      musubi_ai: "musubi",
      musubi_support: "musubi",
      osn_social: "musubi",
      musubi_landing: "musubi",
      zap_api: "zap",
      pulse_landing: "pulse",
    });
    expect(new Set(ALL).size).toBe(13);
    expect(STACKS.map((s) => s.key)).toEqual(EVERY_STACK);
  });

  test("every surface has a dev job", () => {
    expect(SURFACES.filter((s) => s.dev === undefined).map((s) => s.key)).toEqual([]);
  });

  test("job ids and names are distinct, over surfaces and stacks", () => {
    const jobs = [
      ...SURFACES.flatMap((s) => (s.production === undefined ? [s.dev] : [s.dev, s.production])),
      ...STACKS.flatMap((s) => (s.production === undefined ? [s.job] : [s.job, s.production])),
    ];
    const ids = jobs.map((job) => job.id);
    const names = jobs.map((job) => job.name);
    expect(new Set(ids).size).toBe(ids.length);
    expect(new Set(names).size).toBe(names.length);
  });

  test("isSurfaceKey accepts the keys and nothing else", () => {
    for (const key of ALL) expect(isSurfaceKey(key)).toBe(true);
    for (const bad of ["", "cire-api", "cire/api", "CIRE_API", "zap"])
      expect(isSurfaceKey(bad)).toBe(false);
  });

  test("surface() looks a key up", () => {
    expect(surface("osn_social").production?.name).toBe("Record musubi/social — production");
  });

  test("DS1: every API Worker on production and every site whose Worker serves its host ships through its stack, recorded by a record job; an off site not at all", () => {
    expect(
      Object.fromEntries(
        SURFACES.map((s) => [s.key, s.production === undefined ? "none" : s.production.id]),
      ),
    ).toEqual({
      cire_api: "record-cire-api",
      cire_invites: "record-cire-invites",
      cire_billing: "record-cire-billing",
      cire_host: "record-cire-host",
      cire_vendor: "record-cire-vendor",
      cire_landing: "record-cire-landing",
      osn_api: "record-osn-api",
      musubi_ai: "none",
      musubi_support: "none",
      osn_social: "record-osn-social",
      musubi_landing: "record-musubi-landing",
      zap_api: "record-zap-api",
      pulse_landing: "none",
    });
    expect(surface("musubi_landing").production?.name).toBe("Record musubi/landing — production");
    expect(surface("osn_api").production?.name).toBe("Record osn/api — production");
    expect(surface("cire_billing").production?.name).toBe("Record cire/billing — production");
  });

  test("DS4: a stack has a production job exactly when one of its surfaces ships to production", () => {
    expect(STACKS.map((s) => [s.key, s.production !== undefined])).toEqual(
      STACKS.map((s) => [s.key, SURFACES.some((x) => x.stack === s.key && stackDeployed(x))]),
    );
    expect(PRODUCTION_STACKS.map((s) => [s.key, s.production.id, s.production.name])).toEqual([
      ["musubi", "stack-musubi-production", "Alchemy musubi stack — production"],
      ["cire", "stack-cire-production", "Alchemy cire stack — production"],
      ["zap", "stack-zap-production", "Alchemy zap stack — production"],
    ]);
    expect(SURFACES.filter(stackDeployed).map((s) => s.key)).toEqual([
      "cire_api",
      "cire_invites",
      "cire_billing",
      "cire_host",
      "cire_vendor",
      "cire_landing",
      "osn_api",
      "osn_social",
      "musubi_landing",
      "zap_api",
    ]);
  });
});

describe("which surfaces a change redeploys", () => {
  test.each([
    ["cire/api/src/index.ts", ["cire_api"]],
    ["cire/db/migrations/0090_x.sql", ["cire_api"]],
    ["scripts/cire-db-migrate.ts", ["cire_api"]],
    ["scripts/migration-files.ts", ["cire_api"]],
    ["cire/db/migrations/20261021031500_add_bio.sql", ["cire_api"]],
    ["cire/invites/src/pages/index.astro", ["cire_invites"]],
    ["cire/host/src/App.tsx", ["cire_host"]],
    ["cire/vendor/src/App.tsx", ["cire_vendor"]],
    ["cire/landing/src/pages/index.astro", ["cire_landing"]],
    ["cire/ui/src/Button.tsx", ["cire_invites", "cire_host", "cire_vendor", "cire_landing"]],
    [
      "cire/dietary/src/index.ts",
      ["cire_api", "cire_invites", "cire_host", "cire_vendor", "cire_landing"],
    ],
    ["cire/places/src/index.ts", ["cire_api", "cire_invites", "cire_host", "cire_vendor"]],
    ["cire/guest-email/src/index.ts", ["cire_api", "cire_invites", "cire_host"]],
    ["cire/theme/src/index.ts", ["cire_api", "cire_invites", "cire_host", "cire_vendor"]],
    ["cire/invite-frames/src/index.ts", ["cire_api", "cire_invites", "cire_host"]],
    ["cire/envelope/src/index.ts", ["cire_api", "cire_invites", "cire_host"]],
    ["cire/envelope/package.json", ["cire_api", "cire_invites", "cire_host"]],
    ["cire/envelope/src/scene.ts", ["cire_invites"]],
    ["cire/envelope/src/seal/index.ts", ["cire_invites"]],
    ["cire/build-tools/src/index.ts", ["cire_invites", "cire_host", "cire_vendor"]],
    ["cire/waves/vendor/controller.ts", ["cire_host"]],
    ["cire/billing/src/plans.ts", ["cire_billing"]],
    ["shared/billing-worker/src/service.ts", ["cire_billing"]],
    ["shared/billing-worker/migrations/20261204184632_vendor_billing.sql", ["cire_billing"]],
    ["osn/api/src/index.ts", ["osn_api"]],
    ["osn/db/drizzle/0009_x.sql", ["osn_api"]],
    ["musubi/social/src/App.tsx", ["osn_social"]],
    ["osn/client/src/index.ts", ["osn_social"]],
    ["osn/auth-ui/src/index.ts", ["osn_social"]],
    ["zap/api/src/index.ts", ["zap_api"]],
    ["zap/db/drizzle/0001_x.sql", ["zap_api"]],
    ["README.md", []],
    ["wiki/shared/production-deploy.md", []],
    ["pulse/app/src/index.ts", []],
    ["scripts/release-plan.ts", []],
  ] as const)("%s", (file, expected) => {
    expect(redeployed([file], "production").toSorted()).toEqual([...expected].toSorted());
  });

  test.each([
    "shared/ui/src/Button.tsx",
    "patches/some-package.patch",
    "bun.lock",
    "package.json",
    "turbo.json",
    "tsconfig.json",
    ".browserslistrc",
    "scripts/deploy-surfaces.ts",
  ])("%s redeploys every surface on both tiers", (file) => {
    expect(redeployed([file], "production")).toEqual(PRODUCTION);
    expect(redeployed([file], "dev")).toEqual(ALL);
  });

  test("a nested package.json is not the root one", () => {
    expect(redeployed(["cire/host/package.json"], "production")).toEqual(["cire_host"]);
  });

  test("each tier's own workflow file redeploys that tier only", () => {
    expect(redeployed([WORKFLOW_FILE.dev], "dev")).toEqual(ALL);
    expect(redeployed([WORKFLOW_FILE.dev], "production")).toEqual([]);
    expect(redeployed([WORKFLOW_FILE.production], "production")).toEqual(PRODUCTION);
    expect(redeployed([WORKFLOW_FILE.production], "dev")).toEqual([]);
  });

  test.each(["scripts/smoke-check.ts", "scripts/worker-deployments.ts"])(
    "%s redeploys every dev surface, each of which runs it, and no production surface",
    (file) => {
      expect(redeployed([file], "dev")).toEqual(ALL);
      expect(stacksDeployed([file])).toEqual(EVERY_STACK);
      expect(redeployed([file], "production")).toEqual([]);
      expect(sharedPath(file, "dev")).toBe(false);
      expect(deployReason(surface("pulse_landing"), [file], "dev")).toBe(
        `${file} changed, which checks every dev deploy`,
      );
    },
  );

  test.each(["scripts/guest-route-parity.ts", "scripts/guest-route-parity-reference.js"])(
    "%s redeploys the guest site on dev, whose stack job runs the comparison after the deploy, and no production surface",
    (file) => {
      expect(redeployed([file], "dev")).toEqual(["cire_invites"]);
      expect(stacksDeployed([file])).toEqual(["cire"]);
      expect(redeployed([file], "production")).toEqual([]);
      expect(sharedPath(file, "dev")).toBe(false);
      expect(deployReason(surface("cire_invites"), [file], "dev")).toBe(
        `${file} changed, which checks this surface's dev deploy`,
      );
    },
  );

  test("DS2: a change under cire/infra/ redeploys every cire surface on both tiers", () => {
    const file = "cire/infra/alchemy.run.ts";
    const cire: SurfaceKey[] = [
      "cire_api",
      "cire_invites",
      "cire_billing",
      "cire_host",
      "cire_vendor",
      "cire_landing",
    ];
    expect(redeployed([file], "dev")).toEqual(cire);
    expect(stacksDeployed([file])).toEqual(["cire"]);
    expect(redeployed([file], "production")).toEqual(cire);
    for (const key of cire) {
      expect(deployReason(surface(key), [file], "production")).toBe(
        `${file} changed, which the cire stack deploys`,
      );
    }
    expect(SURFACES.filter((s) => changesContent(s, file)).map((s) => s.key)).toEqual(cire);
    expect(stack("cire").paths.test(file)).toBe(true);
  });

  test("a change to musubi landing runs the musubi stack", () => {
    const file = "musubi/landing/src/x.astro";
    expect(redeployed([file], "dev")).toEqual(["musubi_landing"]);
    expect(stacksDeployed([file])).toEqual(["musubi"]);
  });

  test("DS2: a change under shared/infra/ runs every dev stack, and on production every surface its stacks deploy", () => {
    const file = "shared/infra/src/hosts.ts";
    expect(stacksDeployed([file])).toEqual(EVERY_STACK);
    expect(redeployed([file], "dev")).toEqual(ALL);
    expect(redeployed([file], "production")).toEqual(PRODUCTION);
    expect(deployReason(surface("musubi_landing"), [file], "production")).toBe(
      `${file} changed, which the musubi stack deploys`,
    );
    expect(deployReason(surface("zap_api"), [file], "production")).toBe(
      `${file} changed, which the zap stack deploys`,
    );
    expect(PRODUCTION_SURFACES.filter((s) => changesContent(s, file)).map((s) => s.key)).toEqual(
      PRODUCTION,
    );
    expect(redeployed(["shared/ui/src/x.ts"], "dev")).toEqual(ALL);
    expect(redeployed(["shared/ui/src/x.ts"], "production")).toEqual(PRODUCTION);
  });

  test("a change under zap/infra/ runs the zap stack and ships zap-api on production", () => {
    expect(stacksDeployed(["zap/infra/alchemy.run.ts"])).toEqual(["zap"]);
    expect(redeployed(["zap/infra/alchemy.run.ts"], "production")).toEqual(["zap_api"]);
    expect(changesContent(surface("zap_api"), "zap/infra/alchemy.run.ts")).toBe(true);
    expect(changesContent(surface("zap_api"), "zap/api/src/index.ts")).toBe(true);
  });

  test("the reason names the file that caused it", () => {
    expect(
      deployReason(surface("cire_api"), ["README.md", "cire/api/a.ts", "cire/api/b.ts"], "dev"),
    ).toBe("cire/api/a.ts changed, and 1 more of its files");
    expect(deployReason(surface("cire_api"), ["cire/api/a.ts"], "dev")).toBe(
      "cire/api/a.ts changed",
    );
    expect(deployReason(surface("osn_api"), ["bun.lock", "osn/api/a.ts"], "dev")).toBe(
      "bun.lock changed, which every surface builds from",
    );
    expect(deployReason(surface("osn_api"), ["README.md"], "dev")).toBeUndefined();
  });

  test("DS5: a change under shared/billing-worker/ deploys the cire billing Worker alone, through the cire stack; one under shared/billing/ every surface", () => {
    const file = "shared/billing-worker/src/index.ts";
    expect(sharedPath(file, "dev")).toBe(false);
    expect(redeployed([file], "dev")).toEqual(["cire_billing"]);
    expect(redeployed([file], "production")).toEqual(["cire_billing"]);
    expect(stacksDeployed([file])).toEqual(["cire"]);
    expect(SURFACES.filter((s) => changesContent(s, file)).map((s) => s.key)).toEqual([
      "cire_billing",
    ]);
    expect(sharedPath("shared/billing/src/index.ts", "dev")).toBe(true);
    expect(redeployed(["shared/billing/src/index.ts"], "dev")).toEqual(ALL);
  });

  test("sharedPath anchors on the whole path", () => {
    expect(sharedPath("shared/x", "dev")).toBe(true);
    expect(sharedPath("cire/shared/x", "dev")).toBe(false);
    expect(sharedPath("bun.lockb", "dev")).toBe(false);
  });
});

describe("changesContent: what a surface is built from", () => {
  test("its own paths and the shared content", () => {
    expect(changesContent(surface("cire_host"), "cire/host/src/App.tsx")).toBe(true);
    expect(changesContent(surface("cire_host"), "cire/ui/src/Button.tsx")).toBe(true);
    expect(changesContent(surface("cire_host"), "bun.lock")).toBe(true);
    expect(changesContent(surface("cire_host"), "shared/ui/src/Button.tsx")).toBe(true);
  });

  test("not the workflow files or the surface map, which change how it deploys, not what", () => {
    for (const file of [
      WORKFLOW_FILE.dev,
      WORKFLOW_FILE.production,
      "scripts/deploy-surfaces.ts",
      "scripts/smoke-check.ts",
    ]) {
      expect(changesContent(surface("cire_host"), file)).toBe(false);
    }
  });

  test("not another surface's files", () => {
    expect(changesContent(surface("cire_host"), "cire/api/src/index.ts")).toBe(false);
  });
});

describe("a Bend law set redeploys nothing", () => {
  const laws = [
    "osn/api/laws/account-deletion/LAWS.bend",
    "osn/api/laws/account-deletion/model.mjs",
    "cire/api/laws/account-deletion/weddings.bend",
    "cire/api/laws/account-deletion/model.d.mts",
    "zap/api/laws/messaging/PROOF.bend",
    "shared/ui/laws/focus/LAWS.bend",
    "cire/infra/laws/x/LAWS.bend",
    "shared/infra/laws/x/LAWS.bend",
  ];

  test.each(laws)("%s, alone, redeploys no surface and no stack", (file) => {
    expect(redeployed([file], "production")).toEqual([]);
    expect(redeployed([file], "dev")).toEqual([]);
    expect(stacksDeployed([file])).toEqual([]);
    for (const target of SURFACES) expect(changesContent(target, file)).toBe(false);
  });

  test("beside a change to the service, the service still redeploys, for the service's file", () => {
    expect(
      redeployed(["osn/api/laws/account-deletion/LAWS.bend", "osn/api/src/index.ts"], "production"),
    ).toEqual(["osn_api"]);
    expect(
      deployReason(surface("cire_api"), ["cire/api/laws/x/LAWS.bend", "cire/api/src/a.ts"], "dev"),
    ).toBe("cire/api/src/a.ts changed");
  });

  test.each([
    "osn/api/tests/laws/deletion-lifecycle.test.ts",
    "osn/api/src/laws.ts",
    "cire/api/src/laws/x.ts",
    "osn/api/laws/helper.ts",
  ])("%s is not a law set, and still redeploys its surface", (file) => {
    expect(redeployed([file], "production").length).toBeGreaterThan(0);
  });
});

describe("devDecisions: the dev tier's push diff", () => {
  const dev = SURFACES.filter((s) => s.dev !== undefined).map((s) => s.key);

  test("decides the dev surfaces only", () => {
    expect(devDecisions({ event: "push", files: [] }).map((d) => d.key)).toEqual(dev);
  });

  test("a push deploys what it changed", () => {
    const decisions = devDecisions({ event: "push", files: ["cire/landing/src/a.astro"] });
    expect(decisions.filter((d) => d.deploy).map((d) => d.key)).toEqual(["cire_landing"]);
  });

  test("a trigger with no diff base deploys everything", () => {
    const decisions = devDecisions({ event: "workflow_dispatch", files: [] });
    expect(decisions.every((d) => d.deploy)).toBe(true);
    expect(decisions[0]?.reason).toContain("workflow_dispatch");
  });

  test("a push that could not be diffed deploys everything", () => {
    const decisions = devDecisions({ event: "push", files: undefined });
    expect(decisions.every((d) => d.deploy)).toBe(true);
    expect(decisions[0]?.reason).toContain("could not be diffed");
  });
});
