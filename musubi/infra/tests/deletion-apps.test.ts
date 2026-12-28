import { PRODUCTION_STAGE_HOSTS, stageHosts, type StageHosts } from "@shared/infra/no-alchemy";
import { describe, expect, test } from "vitest";

import { DELETION_APP_HOSTS, musubiDeclaration, musubiProductionApis } from "../src/declaration";

const URL_VARS = { pulse: "PULSE_API_URL", zap: "ZAP_API_URL", cire: "CIRE_API_URL" } as const;

const API_HOST_KEYS = { pulse: "pulseApi", zap: "zapApi", cire: "cireApi" } as const;

const APPS = ["pulse", "zap", "cire"] as const;

const tiers: ReadonlyArray<readonly [string, StageHosts, Readonly<Record<string, string>>]> = [
  [
    "dev",
    stageHosts("example.test", "dev"),
    musubiDeclaration({
      stage: "dev",
      hosts: stageHosts("example.test", "dev"),
      generatedDir: ".generated",
    }).osnApi.vars,
  ],
  [
    "production",
    PRODUCTION_STAGE_HOSTS,
    musubiProductionApis({ hosts: PRODUCTION_STAGE_HOSTS, generatedDir: ".generated" }).osnApi.vars,
  ],
];

describe("where osn-api's account deletion reaches each app", () => {
  test.each(tiers)(
    "on %s, every app has its API origin or is declared absent",
    (_tier, hosts, vars) => {
      const absent = new Set((vars.OSN_DELETION_ABSENT_APPS ?? "").split(",").filter(Boolean));
      const found = APPS.map((app) => ({
        app,
        url: vars[URL_VARS[app]],
        absent: absent.has(app),
      }));
      const expected = APPS.map((app) => {
        const host = (hosts as unknown as Readonly<Record<string, string | undefined>>)[
          API_HOST_KEYS[app]
        ];
        return host === undefined
          ? { app, url: undefined, absent: true }
          : { app, url: `https://${host}`, absent: false };
      });
      expect(found).toEqual(expected);
    },
  );

  test("the declared app list names exactly the apps osn-api's deletion reaches", () => {
    expect(Object.keys(DELETION_APP_HOSTS).toSorted()).toEqual(Object.keys(URL_VARS).toSorted());
  });

  test.each(tiers)(
    "on %s, Musubi may send a person back only to cire's organiser portal",
    (_tier, hosts, vars) => {
      expect(vars.CIRE_ORGANISER_ORIGIN).toBe(`https://${hosts.cireHost}`);
    },
  );

  test("zap-api and cire-api run on dev and production, so neither may skip them", () => {
    for (const [, , vars] of tiers) {
      expect(vars.ZAP_API_URL).toMatch(/^https:\/\//);
      expect(vars.CIRE_API_URL).toMatch(/^https:\/\//);
      expect(vars.OSN_DELETION_ABSENT_APPS ?? "").not.toContain("zap");
      expect(vars.OSN_DELETION_ABSENT_APPS ?? "").not.toContain("cire");
    }
  });
});
