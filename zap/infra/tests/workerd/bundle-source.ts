import { resolve } from "node:path";

import { bindingKinds, type BundleSource, type BundleSourceProps } from "@shared/infra";

import { evaluateZap, productionEnv, resourcesOf, stackEnv } from "../evaluate";

/** The zap stack, evaluated offline, for `shared/infra/scripts/bundle-worker.ts`. */
export const bundleSource: BundleSource = {
  dir: resolve(import.meta.dirname, "../.."),
  props: async (stage, id): Promise<BundleSourceProps> => {
    const evaluation = await evaluateZap({
      stage,
      env: stage === "production" ? productionEnv() : stackEnv(),
    });
    const props = resourcesOf(evaluation)[id]?.Props;
    if (props?.main === undefined || props.build === undefined) {
      throw new Error(`the zap stack declares no bundled ${id}`);
    }
    return {
      main: props.main,
      worker: props,
      bindings: bindingKinds(props.env ?? {}),
      build: props.build,
      compatibility: {
        date: props.compatibility?.date ?? "",
        flags: props.compatibility?.flags ?? [],
      },
    };
  },
};
