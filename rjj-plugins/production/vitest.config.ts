// Runs the plugin's tests on core's test runner: `npm test` here, or
// ../../frontend/node_modules/.bin/vitest run --config vitest.config.ts
import { defineConfig } from 'vitest/config';
import { fileURLToPath } from 'node:url';

const core = fileURLToPath(new URL('../../frontend/', import.meta.url));

export default defineConfig({
  resolve: { alias: [{ find: /^@core\//, replacement: `${core}src/` }] },
  server: { fs: { allow: [core, fileURLToPath(new URL('.', import.meta.url))] } },
  test: {
    root: fileURLToPath(new URL('.', import.meta.url)),
    environment: 'node',
    include: ['src/**/*.test.ts'],
    setupFiles: [`${core}src/test/setup.ts`],
    deps: { moduleDirectories: ['node_modules', `${core}node_modules`] },
  },
});
