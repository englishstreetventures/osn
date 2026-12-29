import {
  origin,
  physicalName,
  refuseProductionTier,
  type PrebuiltSite,
  type SiteWorkerInput,
  type StageHosts,
} from "@shared/infra/no-alchemy";

interface PulseDeclaration {
  readonly pulseLanding: SiteWorkerInput;
  /** The site directory the stack uploads as built, and the origin its build for `stage` holds. */
  readonly prebuilt: readonly PrebuiltSite[];
}

const LANDING_DIST = "../landing/dist";

/**
 * Every name, domain and setting the pulse stack declares at `stage`: pulse
 * landing, a static site whose Worker also serves `GET /api/geo`. Pure; the
 * host comes from `hosts`. The production tier is refused until its stack is
 * declared.
 *
 * The site's build reads `PUBLIC_APP_URL`, the Pulse app every "Find events"
 * link points at. The Pulse app has no dev deploy, so the dev build leaves it
 * unset and the links keep the build's local default.
 */
export function pulseDeclaration(input: {
  readonly stage: string;
  readonly hosts: StageHosts;
}): PulseDeclaration {
  const { stage, hosts } = input;
  refuseProductionTier(stage);
  return {
    pulseLanding: {
      name: physicalName(
        { base: "pulse-landing", dev: "pulse-landing-dev", production: "pulse-landing" },
        stage,
      ),
      stage,
      directory: LANDING_DIST,
      redirectsFile: true,
      entry: {
        main: "../landing/worker/index.ts",
        compatibility: { date: "2026-08-31", flags: ["temporal"] },
        runWorkerFirst: ["/api/*"],
      },
      domain: hosts.pulseLanding,
      workersDev: false,
      // DEFER: preview URLs stay off, as no Access app covers them, until englishstreetventures/osn#1578 lands.
      previewUrls: false,
      htmlHandling: "auto-trailing-slash",
      notFoundHandling: "none",
      issues: true,
    },
    prebuilt: [
      { site: "@pulse/landing", directory: LANDING_DIST, origins: [origin(hosts.pulseLanding)] },
    ],
  };
}
