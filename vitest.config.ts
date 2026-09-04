import { configDefaults, defineConfig } from 'vitest/config';
import path from 'path';

export default defineConfig({
  test: {
    globals: true,
    environment: 'node',
    exclude: [
      ...configDefaults.exclude,
      'cli/lib/__tests__/**/*.test.js',
      // Native release-validation suites use Node's built-in test runner so
      // they can execute before Vitest is installed in packaging-only environments.
      'scripts/__tests__/**/*.test.mjs',
    ],
  },
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
    },
  },
});
