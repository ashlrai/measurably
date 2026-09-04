import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["scripts/__tests__/production-release-workflow.test.mjs"],
  },
});
