import { resolve } from "node:path";

import { bindingKinds, type BundleSource, type BundleSourceProps } from "@shared/infra";

import {
  evaluateCire,
  productionEnv,
  removeEvaluations,
  resourcesOf,
  serviceBindingKinds,
  stackEnv,
} from "../evaluate";

/** The cire stack, evaluated offline, for `shared/infra/scripts/bundle-worker.ts`. */
export const bundleSource: BundleSource = {
  dir: resolve(import.meta.dirname, "../.."),
  props: async (stage, id): Promise<BundleSourceProps> => {
    const evaluation = await evaluateCire({
      stage,
      env: stage === "production" ? productionEnv() : stackEnv(),
    });
    const props = resourcesOf(evaluation)[id]?.Props;
    removeEvaluations();
    if (props?.main == null || props.build === undefined) {
      throw new Error(`the cire stack declares no bundled ${id}`);
    }
    return {
      main: props.main,
      worker: props,
      bindings: { ...serviceBindingKinds(evaluation, id), ...bindingKinds(props.env ?? {}) },
      build: props.build,
      compatibility: {
        date: props.compatibility?.date ?? "",
        flags: props.compatibility?.flags ?? [],
      },
    };
  },
};
