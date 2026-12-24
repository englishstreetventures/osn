import { eslintCompatPlugin } from "@oxlint/plugins";

import { fakeTemporalWithDateRule } from "./rules/fake-temporal-with-date.ts";
import { noBaseVariantAtCallSiteRule } from "./rules/no-base-variant-at-call-site.ts";
import { noControlInLiveRegionRule } from "./rules/no-control-in-live-region.ts";
import { noDateRule } from "./rules/no-date.ts";
import { noEmptySuiteRule } from "./rules/no-empty-suite.ts";
import { noInOperatorKeyGuardRule } from "./rules/no-in-operator-key-guard.ts";
import { noLiteralMotionRule } from "./rules/no-literal-motion.ts";
import { noModuleScopeProcessEnvRule } from "./rules/no-module-scope-process-env.ts";
import { noNonSubscribingStoreReadRule } from "./rules/no-non-subscribing-store-read.ts";
import { noSequentialIndependentAwaitRule } from "./rules/no-sequential-independent-await.ts";
import { noSerialEffectConcurrencyRule } from "./rules/no-serial-effect-concurrency.ts";
import { noStackedDocBlockRule } from "./rules/no-stacked-doc-block.ts";
import { noTrackerRefInCommentRule } from "./rules/no-tracker-ref-in-comment.ts";
import { noUnboundedInArrayRule } from "./rules/no-unbounded-in-array.ts";

/** House Oxlint rules — repo-specific rules, kept out of the vendored anti-slop tree. */
const housePlugin = eslintCompatPlugin({
  meta: { name: "house" },
  rules: {
    "fake-temporal-with-date": fakeTemporalWithDateRule,
    "no-base-variant-at-call-site": noBaseVariantAtCallSiteRule,
    "no-control-in-live-region": noControlInLiveRegionRule,
    "no-date": noDateRule,
    "no-empty-suite": noEmptySuiteRule,
    "no-in-operator-key-guard": noInOperatorKeyGuardRule,
    "no-literal-motion": noLiteralMotionRule,
    "no-module-scope-process-env": noModuleScopeProcessEnvRule,
    "no-non-subscribing-store-read": noNonSubscribingStoreReadRule,
    "no-sequential-independent-await": noSequentialIndependentAwaitRule,
    "no-serial-effect-concurrency": noSerialEffectConcurrencyRule,
    "no-stacked-doc-block": noStackedDocBlockRule,
    "no-tracker-ref-in-comment": noTrackerRefInCommentRule,
    "no-unbounded-in-array": noUnboundedInArrayRule,
  },
});

export default housePlugin;
