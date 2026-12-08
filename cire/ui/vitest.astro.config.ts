import { fileURLToPath } from "node:url";

import { getViteConfig } from "astro/config";

export default getViteConfig(
  {
    test: {
      name: "astro",
      environment: "node",
      include: ["tests/**/*.astro.test.ts"],
      setupFiles: ["../../shared/test-config/no-jest-dom.ts"],
    },
  },
  { root: fileURLToPath(new URL(".", import.meta.url)), logLevel: "error" },
);
